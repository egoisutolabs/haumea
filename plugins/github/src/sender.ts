// The sender of a GitHub instance: a reply goes out as an issue or pull request comment.
import { Clock, Duration, Effect, Schema } from "effect";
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
import type { GithubSettings } from "./settings.ts";

export { refused } from "./refusal.ts";

/**
 * The most characters of a comment's text that haumea sends in one comment. GitHub refuses a body over 65,536
 * characters; the rest is room for the marker that `send` adds.
 */
export const COMMENT_CHARS = 60_000;

/** The hidden marker in each comment haumea posts: the outbox message id, to find a comment that went out. */
export const marker = (messageId: string): string =>
    `<!-- haumea:${messageId} -->`;

/** How far back the sender looks for a comment it posted already. */
export const MARKER_WINDOW = Duration.hours(6);

/** How many comments GitHub gives in one page, and the most pages the sender reads of one conversation. */
const PAGE = 100;

export const MARKER_PAGES = 10;

const Comments = Schema.Array(
    Schema.Struct({ body: Schema.optionalKey(Schema.NullOr(Schema.String)) })
);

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

        // The comments of the last hours are enough: the outbox gives a message up long before that.
        const posted = (target: IssueTarget, token: string, id: string) =>
            Effect.gen(function* () {
                const since = new Date(
                    (yield* Clock.currentTimeMillis) -
                        Duration.toMillis(MARKER_WINDOW)
                ).toISOString();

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
                        comments.some((comment) =>
                            (comment.body ?? "").includes(marker(id))
                        )
                    )
                        return true;

                    if (comments.length < PAGE) return false;
                }

                return false;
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
                if (yield* posted(target, token, message.id)) return;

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
                                      ? refused(
                                            error.response?.status,
                                            error.response?.headers
                                        )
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
