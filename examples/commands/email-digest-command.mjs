// @ts-check
// Add `haumea digest <source-id>`: read counters from a Source's own service and print them as a mail text.
import { Effect, Schema } from "effect";

const Counters = Schema.Record(Schema.String, Schema.Number);

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function emailDigest(haumea) {
    return haumea.plugin({
        name: "email-digest",
        commands: [
            haumea.command({
                name: "digest",
                description:
                    "Print a digest of a Source's counters: haumea digest pager.",
                // The Layer of a plugin is not built for a command that says it needs none.
                layer: false,
                run: ([source = ""]) =>
                    Effect.gen(function* () {
                        // What the command line gives is the service CurrentCommand.
                        const command = yield* haumea.CurrentCommand;
                        // The settings of a Source instance, with their `env:` references already resolved.
                        const endpoint = command.settings(source)?.["endpoint"];
                        // A secret from `haumea secret set DIGEST_TOKEN`, or from the environment.
                        const token = command.secrets["DIGEST_TOKEN"];

                        // A command that fails ends with code 1, and the person reads the message.
                        if (typeof endpoint !== "string")
                            return yield* Effect.fail(
                                new Error(
                                    `No Source "${source}" with an endpoint.`
                                )
                            );

                        if (token === undefined)
                            return yield* Effect.fail(
                                new Error("Run: haumea secret set DIGEST_TOKEN")
                            );

                        const counters = yield* Effect.tryPromise({
                            try: async (signal) => {
                                const response = await fetch(
                                    `${endpoint}/counters`,
                                    {
                                        signal,
                                        headers: {
                                            authorization: `Bearer ${token}`,
                                        },
                                    }
                                );

                                if (!response.ok)
                                    throw new Error(
                                        `The service answered ${response.status}.`
                                    );

                                return Schema.decodeUnknownSync(Counters)(
                                    await response.json()
                                );
                            },
                            catch: (cause) =>
                                cause instanceof Error
                                    ? cause
                                    : new Error(String(cause)),
                        });

                        // Print plain lines: `haumea digest pager | mail -s Digest team@example.com`.
                        yield* command.say(`Digest for ${source}`);

                        for (const [name, count] of Object.entries(counters))
                            yield* command.say(`${name}: ${count}`);
                    }),
            }),
        ],
    });
}
