// @ts-check
// A Source for a provider that has no webhook: haumea asks it for new items at an interval. `poll.run` gets the
// cursor of the last turn and answers the new events with the next cursor. haumea stores every event first and
// the cursor after, so a turn that a crash cut runs again, and the event's `id` makes the copy a no-op.
import { Effect, Schema } from "effect";

const Issues = Schema.Array(
    Schema.Struct({
        id: Schema.Number,
        title: Schema.String,
        author: Schema.String,
    })
);

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function pollSource(haumea) {
    return haumea.source({
        kind: "tracker",
        description: "New issues of a tracker, asked for every minute.",
        settings: Schema.Struct({
            endpoint: Schema.String,
            token: Schema.String,
        }),
        // `haumea source add tracker issues` writes these: a secret reference, and no admission authority.
        setup: (prefix) => ({
            settings: {
                endpoint: "https://tracker.example",
                token: `env:${prefix}_TOKEN`,
            },
            policy: { allowed: [], bots: [], admission: {} },
            people: true,
            next: "Set the tracker's address in the config, then add the people who may ask to the Policy.",
        }),
        poll: {
            every: "1 minute",
            // The cursor is the id of the newest issue haumea has seen: nothing on the first turn.
            run: (cursor, settings) =>
                Effect.gen(function* () {
                    const since = typeof cursor === "number" ? cursor : 0;

                    const issues = yield* Effect.tryPromise(async (signal) => {
                        const response = await fetch(
                            `${settings.endpoint}/issues?after=${since}`,
                            {
                                signal,
                                headers: {
                                    authorization: `Bearer ${settings.token}`,
                                },
                            }
                        );

                        // A turn that fails is logged and tried again at the next interval, from the same cursor.
                        if (!response.ok)
                            throw new Error(
                                `The tracker answered ${response.status}.`
                            );

                        return Schema.decodeUnknownSync(Issues)(
                            await response.json()
                        );
                    });

                    const events = issues.map((issue) => ({
                        // The provider's own id: the same issue is the same event on every turn.
                        id: `issue-${issue.id}`,
                        thread: `issue/${issue.id}`,
                        text: issue.title,
                        actor: { id: issue.author, human: true },
                    }));

                    // Without a cursor in the answer, the cursor stays where it was.
                    return issues.length === 0
                        ? { events }
                        : {
                              events,
                              cursor: Math.max(
                                  ...issues.map((issue) => issue.id)
                              ),
                          };
                }),
        },
    });
}
