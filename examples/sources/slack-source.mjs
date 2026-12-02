// Receive chat messages in the JSON form of Slack's Events API and answer through an incoming webhook.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function slackSource(haumea) {
    const Event = Schema.Struct({
        event: Schema.Struct({
            type: Schema.Literal("message"),
            channel: Schema.String,
            user: Schema.String,
            text: Schema.String,
            ts: Schema.String,
            thread_ts: Schema.optionalKey(Schema.String),
        }),
    });

    return haumea.source({
        kind: "slack-webhook",
        description: "Chat messages from a relay, answered through a webhook.",
        settings: Schema.Struct({
            secret: Schema.String,
            webhook: Schema.String,
        }),
        // `haumea source add slack-webhook chat` writes these. Both values stay in the secrets file.
        setup: (prefix) => ({
            settings: {
                secret: `env:${prefix}_SECRET`,
                webhook: `env:${prefix}_WEBHOOK`,
            },
            policy: { allowed: [], bots: [], admission: {} },
            people: true,
            next: "Point your relay at <route> with the x-haumea-token header, then add people to the Policy.",
        }),
        // The route checks this shared secret. Slack signs its own requests in another way, so put a small
        // relay in front that checks Slack's signature and adds the header.
        secret: (settings) => settings.secret,
        receive: (body) =>
            Effect.sync(() => {
                const decoded = Schema.decodeUnknownOption(Event)(body);

                // Bot messages, edits and other events have another form: drop them.
                if (decoded._tag === "None") return undefined;

                const { channel, user, text, ts, thread_ts } =
                    decoded.value.event;

                return {
                    id: ts,
                    // A reply stays in the Thread of the message that started it.
                    thread: `${channel}/${thread_ts ?? ts}`,
                    text,
                    actor: { id: user, human: true },
                };
            }),
        send: (message, settings) =>
            Effect.tryPromise(async () => {
                // The address is the thread: "<channel>/<ts of its first message>".
                const [, thread_ts] = message.address.split("/");

                const response = await fetch(settings.webhook, {
                    method: "POST",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({ text: message.text, thread_ts }),
                });

                // A webhook has no idempotency key. A failed send is tried again and can show twice.
                if (!response.ok)
                    throw new Error(`The webhook answered ${response.status}.`);
            }),
    });
}
