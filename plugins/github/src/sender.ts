// The sender of a GitHub instance: a reply goes out as an issue or pull request comment.
import { Clock, Data, Duration, Effect, Schema } from "effect";
import {
    HttpClient,
    HttpClientError,
    HttpClientRequest,
    HttpIncomingMessage,
} from "effect/http";
import { ChannelError, type OutboundMessage } from "@haumea/core/plugin";
import type { Sender, SourceInstance } from "@haumea/core/plugin";
import { parseAddress, type IssueTarget } from "./address.ts";
import { accessTokenOf, API_HEADERS } from "./auth.ts";
import { refused } from "./refusal.ts";
import { isOwn, type GithubSettings } from "./settings.ts";

export { refused } from "./refusal.ts";

/**
 * The most characters of a comment's text that haumea sends in one comment. GitHub refuses a body over 65,536
 * characters; the rest is room for the marker that `send` adds.
 */
export const COMMENT_CHARS = 60_000;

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
