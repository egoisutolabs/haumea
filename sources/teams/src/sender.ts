// The sender of a Teams instance: Bot Connector replies, with a cached client-credentials token. The outgoing activity
// of a message is plain markdown, or the approval card.
import {
    type OutboundMessage,
    ChannelError,
    type Sender,
    type SourceInstance,
} from "@haumea/core/plugin";
import { Clock, Effect, Option, Ref, Schema } from "effect";
import {
    HttpClient,
    HttpClientError,
    HttpClientRequest,
    HttpIncomingMessage,
} from "effect/http";
import { ADDRESS_SEPARATOR } from "./activity.ts";
import type { TeamsSettings } from "./settings.ts";

/** The outgoing activity: plain markdown, or an Adaptive Card with approve and deny buttons. */
export const activityFor = (message: OutboundMessage) => {
    if (message.purpose !== "approval" || message.approvalId === undefined) {
        return { type: "message", text: message.text, textFormat: "markdown" };
    }

    const submit = (title: string, verdict: "approve" | "deny") => ({
        type: "Action.Submit",
        title,
        data: { haumeaApproval: message.approvalId, verdict },
    });

    return {
        type: "message",
        attachments: [
            {
                contentType: "application/vnd.microsoft.card.adaptive",
                content: {
                    type: "AdaptiveCard",
                    version: "1.5",
                    body: [
                        { type: "TextBlock", text: message.text, wrap: true },
                    ],
                    actions: [
                        submit("Approve", "approve"),
                        submit("Deny", "deny"),
                    ],
                },
            },
        ],
    };
};

/**
 * The most characters of a message's text that haumea sends in one Teams message. Teams refuses a message of more
 * than about 28 KB, counted on the whole activity and not on the text alone, so this is well below it.
 */
export const MESSAGE_CHARS = 12_000;

const TokenResponse = Schema.Struct({
    access_token: Schema.String,
    expires_in: Schema.Number,
});

interface CachedToken {
    readonly value: string;
    readonly expiresAt: number;
}

/** The sender of one instance: Bot Connector replies, with a cached client-credentials token. */
export const channel = (instance: SourceInstance<TeamsSettings>) =>
    Effect.gen(function* () {
        const { settings } = instance;

        const http = (yield* HttpClient.HttpClient).pipe(
            HttpClient.filterStatusOk
        );

        const cache = yield* Ref.make(Option.none<CachedToken>());

        const fetchToken = Effect.gen(function* () {
            const request = HttpClientRequest.post(
                `https://login.microsoftonline.com/${settings.tenantId}/oauth2/v2.0/token`
            ).pipe(
                HttpClientRequest.bodyUrlParams({
                    grant_type: "client_credentials",
                    client_id: settings.appId,
                    client_secret: settings.appPassword,
                    scope: "https://api.botframework.com/.default",
                })
            );

            const response = yield* http.execute(request);

            const body =
                yield* HttpIncomingMessage.schemaBodyJson(TokenResponse)(
                    response
                );

            const now = yield* Clock.currentTimeMillis;

            // Refresh one minute before the token expires.
            const token: CachedToken = {
                value: body.access_token,
                expiresAt: now + (body.expires_in - 60) * 1000,
            };

            yield* Ref.set(cache, Option.some(token));

            return token.value;
        });

        const accessToken = Effect.gen(function* () {
            const cached = yield* Ref.get(cache);
            const now = yield* Clock.currentTimeMillis;

            if (Option.isSome(cached) && cached.value.expiresAt > now)
                return cached.value.value;

            return yield* fetchToken;
        });

        const send = (message: OutboundMessage) =>
            Effect.gen(function* () {
                const [serviceUrl = "", conversationId = ""] =
                    message.channel.address.split(ADDRESS_SEPARATOR);

                const url = `${serviceUrl.replace(/\/$/, "")}/v3/conversations/${encodeURIComponent(conversationId)}/activities`;
                const token = yield* accessToken;

                const request = HttpClientRequest.post(url).pipe(
                    HttpClientRequest.bearerToken(token),
                    HttpClientRequest.bodyJsonUnsafe(activityFor(message))
                );

                yield* http.execute(request);
            }).pipe(
                Effect.mapError(
                    (error) =>
                        new ChannelError({
                            channel: message.channel,
                            message: String(error),
                            rejected: refused(
                                error instanceof HttpClientError.HttpClientError
                                    ? error.response?.status
                                    : undefined
                            ),
                        })
                )
            );

        return {
            send,
            buttons: true,
            maxChars: MESSAGE_CHARS,
        } satisfies Sender;
    });

/**
 * Whether Bot Connector refused the message itself: a 4xx answer other than 408 (timeout) and 429 (rate limit).
 * Such a message parks in the outbox instead of retrying.
 */
const refused = (status: number | undefined): boolean =>
    status !== undefined &&
    status >= 400 &&
    status < 500 &&
    status !== 408 &&
    status !== 429;
