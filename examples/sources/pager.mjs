// Receive pager alerts and send replies to a team's pager endpoint: the smallest whole Source. `setup` gives a
// new instance safe starting settings, `secret` guards the route, `receive` reads an alert and `send` answers.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function pager(haumea) {
    const alert = Schema.Struct({
        id: Schema.String,
        room: Schema.String,
        text: Schema.String,
    });

    return haumea.source({
        kind: "pager",
        description: "Receive alerts and reply to the pager room.",
        settings: Schema.Struct({
            secret: Schema.String,
            endpoint: Schema.String,
        }),
        // `haumea source add pager oncall` writes these: a secret reference, and no admission authority.
        setup: (prefix) => ({
            settings: {
                secret: `env:${prefix}_SECRET`,
                endpoint: "https://pager.example/replies",
            },
            // The operator must add admission rules before any alert creates work.
            policy: { allowed: [], bots: [], admission: {} },
            people: false,
            next: "Send alerts to <route> with the x-haumea-token header.",
        }),
        // haumea.source supplies POST /sources/<instance-id>. Incoming requests send this secret in
        // x-haumea-token.
        secret: (settings) => settings.secret,
        receive: (body) =>
            Effect.sync(() => {
                const event = Schema.decodeUnknownSync(alert)(body);

                // Alerts are machine events. They do not impersonate a person.
                return { id: event.id, thread: event.room, text: event.text };
            }),
        send: (message, settings) =>
            Effect.tryPromise(async () => {
                const response = await fetch(settings.endpoint, {
                    method: "POST",
                    headers: {
                        "content-type": "application/json",
                        "x-haumea-token": settings.secret,
                        // The receiver must honor this key so retries do not repeat a reply.
                        "idempotency-key": message.idempotencyKey,
                    },
                    body: JSON.stringify({
                        id: message.id,
                        address: message.address,
                        text: message.text,
                        purpose: message.purpose,
                    }),
                });

                if (!response.ok)
                    throw new Error(`Pager replied ${response.status}.`);
            }),
    });
}
