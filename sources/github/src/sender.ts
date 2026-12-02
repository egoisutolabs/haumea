// The sender of a GitHub instance: a reply goes out as an issue or pull request comment. Before it posts again it
// searches the conversation for haumea's own marker, as evidence of an earlier delivery. An answer of the GitHub API
// means the message is refused for good, or worth another try.
import { Clock, Data, Duration, Effect, Schema } from "effect";
import {
    HttpClient,
    HttpClientRequest,
    HttpIncomingMessage,
    HttpClientError,
} from "effect/http";
import {
    type OutboundMessage,
    ChannelError,
    type Sender,
    type SourceInstance,
} from "@haumea/core/plugin";
import { type IssueTarget, parseAddress } from "./address.ts";
import { API_HEADERS, accessTokenOf } from "./auth.ts";
import { isOwn, type GithubSettings } from "./settings.ts";

/** The 4xx answers that are tried again. */
const RETRIED: ReadonlySet<number> = new Set([401, 403, 404, 408, 429]);

/**
 * Whether GitHub refused the message itself, so that sending it again as it is cannot work: the target is gone for
 * good (410), or the request is not valid (400, 422 and the like). Such a message parks in the outbox instead of
 * retrying.
 *
 * 401, 403 and 404 are not that (dsh: only a gone target is permanent): a token that ran out, an app that is not
 * installed on the repository yet, or a permission that a person still has to give all answer so, and each can be
 * put right while the message waits. A timeout or a rate limit is tried again too.
 */
export const refused = (status: number | undefined): boolean => {
    if (status === undefined || status < 400 || status >= 500) return false;

    return !RETRIED.has(status);
};

/** The hidden marker in each comment haumea posts: the outbox message id, to find a comment that went out. */
export const marker = (messageId: string): string =>
    `<!-- haumea:${messageId} -->`;

/**
 * How far back the sender looks for a comment it posted already, for a message that does not say when it was
 * stored. A stored message is looked for from its own time (less `MARKER_SLACK`), however long ago that is.
 */
export const MARKER_WINDOW = Duration.hours(6);

/** The room for a difference between haumea's clock and GitHub's. */
export const MARKER_SLACK = Duration.minutes(5);

/** How many comments GitHub gives in one page, and the most pages the sender reads of one conversation. */
const PAGE = 100;

/** The most pages searched before delivery must wait for another attempt. */
export const MARKER_PAGES = 10;

const Comments = Schema.Array(
    Schema.Struct({
        body: Schema.optionalKey(Schema.NullOr(Schema.String)),
        user: Schema.optionalKey(
            Schema.NullOr(Schema.Struct({ login: Schema.String }))
        ),
    })
);

/** The look-back read every page it may, and each was full: whether the comment is there is not known. */
class ScanIncomplete extends Data.TaggedError("ScanIncomplete")<{
    readonly message: string;
}> {}

/** Find sent messages with the configured account and client; an incomplete search fails. */
export const commentScan = (deps: {
    readonly settings: GithubSettings;
    readonly api: string;
    readonly http: HttpClient.HttpClient;
}) => {
    const { settings, api, http } = deps;

    // Whether haumea's own comment with this message's marker is on the conversation. The marker in another
    // account's comment proves nothing: anyone can write it.
    const posted = (
        target: IssueTarget,
        token: string,
        message: OutboundMessage
    ) =>
        Effect.gen(function* () {
            const { id } = message;
            const stored = Date.parse(message.storedAt ?? "");

            const from = Number.isNaN(stored)
                ? (yield* Clock.currentTimeMillis) -
                  Duration.toMillis(MARKER_WINDOW)
                : stored - Duration.toMillis(MARKER_SLACK);

            const since = new Date(from).toISOString();

            // A busy conversation has more than one page of comments in the window: read on until a page is
            // not full. GitHub gives the oldest first, so the comment of this message is on a late page.
            for (let page = 1; page <= MARKER_PAGES; page++) {
                const response = yield* http.execute(
                    HttpClientRequest.get(
                        `${api}/repos/${target.repo}/issues/${target.number}/comments`
                    ).pipe(
                        HttpClientRequest.setUrlParams({
                            since,
                            per_page: String(PAGE),
                            page: String(page),
                        }),
                        HttpClientRequest.setHeaders(API_HEADERS),
                        HttpClientRequest.bearerToken(token)
                    )
                );

                const comments =
                    yield* HttpIncomingMessage.schemaBodyJson(Comments)(
                        response
                    );

                if (
                    comments.some(
                        (comment) =>
                            isOwn(settings, comment.user?.login ?? "") &&
                            (comment.body ?? "").includes(marker(id))
                    )
                )
                    return true;

                if (comments.length < PAGE) return false;
            }

            // Not "it is not there": a second comment is worse than a late one, so the outbox tries later.
            return yield* new ScanIncomplete({
                message: `more than ${MARKER_PAGES * PAGE} comments since ${since}: cannot tell whether this message went out`,
            });
        });

    return posted;
};

/**
 * The most characters of a comment's text that haumea sends in one comment. GitHub refuses a body over 65,536
 * characters; the rest is room for the marker that `send` adds.
 */
export const COMMENT_CHARS = 60_000;

/** The sender of one instance: issue and pull request comments, with a token of the configured auth. */
export const channel = (instance: SourceInstance<GithubSettings>) =>
    Effect.gen(function* () {
        const { settings } = instance;

        const api = (settings.apiUrl ?? "https://api.github.com").replace(
            /\/$/,
            ""
        );

        const http = (yield* HttpClient.HttpClient).pipe(
            HttpClient.filterStatusOk
        );

        const accessToken = yield* accessTokenOf(settings.auth, api, http);

        const posted = commentScan({ settings, api, http });

        const send = (message: OutboundMessage) =>
            Effect.gen(function* () {
                const target = parseAddress(message.channel.address);

                if (target === undefined) {
                    return yield* new ChannelError({
                        channel: message.channel,
                        message: `"${message.channel.address}" is not an issue address (owner/name#number).`,
                        rejected: true,
                    });
                }

                const token = yield* accessToken;

                // A crash after the post and before the outbox's mark sends the message again: the comment that
                // carries this message's marker is the proof that it went out.
                if (yield* posted(target, token, message)) return;

                yield* http.execute(
                    HttpClientRequest.post(
                        `${api}/repos/${target.repo}/issues/${target.number}/comments`
                    ).pipe(
                        HttpClientRequest.setHeaders(API_HEADERS),
                        HttpClientRequest.bearerToken(token),
                        HttpClientRequest.bodyJsonUnsafe({
                            body: `${message.text}\n\n${marker(message.id)}`,
                        })
                    )
                );
            }).pipe(
                Effect.mapError((error) =>
                    error instanceof ChannelError
                        ? error
                        : new ChannelError({
                              channel: message.channel,
                              message: String(error),
                              rejected:
                                  error instanceof
                                  HttpClientError.HttpClientError
                                      ? refused(error.response?.status)
                                      : false,
                          })
                )
            );

        return {
            send,
            buttons: false,
            maxChars: COMMENT_CHARS,
        } satisfies Sender;
    });
