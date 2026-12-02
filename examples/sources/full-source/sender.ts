// Owns one case reply attempt with a stable provider idempotency key.
import { ChannelError, type Sender } from "@haumea/core/plugin";
import { Effect } from "effect";

/** Build a sender; the provider must honor idempotency-key across outbox retries. */
export const caseSender = (
    endpoint: string,
    secret: string
): Effect.Effect<Sender> =>
    Effect.succeed({
        buttons: false,
        maxChars: 4000,
        send: (message) =>
            Effect.tryPromise({
                try: async (signal) => {
                    const response = await fetch(endpoint, {
                        method: "POST",
                        signal,
                        headers: {
                            "content-type": "application/json",
                            "x-case-token": secret,
                            "idempotency-key": message.id,
                        },
                        body: JSON.stringify({
                            case: message.channel.address,
                            text: message.text,
                        }),
                    });

                    if (!response.ok)
                        throw new Error(
                            `Case service replied ${response.status}.`
                        );
                },
                catch: (error) =>
                    new ChannelError({
                        channel: message.channel,
                        message: String(error),
                    }),
            }),
    });
