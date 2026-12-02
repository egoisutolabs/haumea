// @ts-check
// Tell another system when a Ticket opens and when it ends, with a POST to a URL from settings.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function ticketWebhook(haumea) {
    return haumea.configure({
        settings: haumea.Settings()(
            "ticket-webhook",
            Schema.Struct({ url: Schema.String })
        ),
        // { "url": "env:TICKET_WEBHOOK_URL" } keeps a URL with a token out of the config file.
        make: ({ url }) => {
            /**
             * One POST of an entry. It succeeds with the status the receiver answered, or with nothing when
             * the receiver could not be reached.
             * @param {import("@haumea/core/plugin").ActivityEntry} entry The notice to send.
             */
            const post = (entry) =>
                Effect.tryPromise((signal) =>
                    fetch(url, {
                        method: "POST",
                        signal,
                        headers: {
                            "content-type": "application/json",
                            // The same entry has the same id: the receiver can drop a second copy.
                            "idempotency-key": entry.id,
                        },
                        body: JSON.stringify({
                            id: entry.id,
                            kind: entry.kind,
                            state: entry.state,
                            ticketId: entry.ticketId,
                            title: entry.title,
                            at: entry.at,
                        }),
                    })
                ).pipe(
                    Effect.map((response) => response.status),
                    Effect.orElseSucceed(() => undefined)
                );

            return {
                hooks: haumea.hooks({
                    // The feed is best effort: the host can drop a notice, and it never sends one again.
                    // Use it to inform, not as a record. The receiver can find a lost one in the dashboard.
                    activity: (entry) =>
                        Effect.gen(function* () {
                            if (
                                entry.kind !== "opened" &&
                                entry.kind !== "ended"
                            )
                                return;

                            // Three tries, at most 0.6 seconds of waiting: the host gives a hook five seconds.
                            for (const pause of [200, 400, 0]) {
                                const status = yield* post(entry);

                                if (status !== undefined && status < 300)
                                    return;

                                // A 4xx answer will not get better. Only a 5xx or a network failure is tried again.
                                if (status !== undefined && status < 500) break;

                                yield* Effect.sleep(pause);
                            }

                            // A hook that fails is logged by the host, with the plugin's name.
                            return yield* Effect.fail(
                                new Error(
                                    `The webhook did not take ${entry.id}.`
                                )
                            );
                        }),
                }),
            };
        },
    });
}
