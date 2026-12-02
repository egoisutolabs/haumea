// The package-example plugin. Edit the parts below for your setup.
import type { Api } from "@haumea/core/plugin";
// Every function of a plugin returns an Effect: a description of work that haumea runs.
import { Effect, Schema } from "effect";

/** Build the parts of this plugin. */
export default (haumea: Api) =>
    haumea.plugin({
        name: "package-example",

        // Add an instance with: haumea source add package-example <id>.
        // Set its secret in the config as env:YOUR_SECRET.
        sources: [
            haumea.source({
                kind: "package-example",
                description: "Events from package-example.",
                settings: Schema.Struct({ secret: Schema.String }),
                setup: (prefix) => ({
                    settings: { secret: `env:${prefix}_SECRET` },
                    policy: { allowed: [], bots: [], admission: {} },
                    people: true,
                    next: "Send events to <route> with the x-haumea-token header.",
                }),
                secret: (settings) => settings.secret,
                // Requests send x-haumea-token and a JSON body with thread and text.
                // Ignore events without a string thread and text by answering nothing.
                receive: (body) => {
                    const event = Schema.decodeUnknownOption(
                        Schema.Struct({
                            thread: Schema.String,
                            text: Schema.String,
                        })
                    )(body);

                    return Effect.succeed(
                        event._tag === "Some" ? event.value : undefined
                    );
                },
            }),
        ],

        // The Policy must allow this tool before an agent can call it.
        tools: [
            haumea.tool({
                name: "plugin_package_example_echo",
                description: "Repeat a text.",
                parameters: Schema.Struct({ text: Schema.String }),
                readOnly: true,
                // `run` returns an Effect: Effect.succeed(value) for a value you have,
                // Effect.tryPromise(() => fetch(...)) for a promise.
                run: ({ text }) => Effect.succeed(text),
            }),
        ],
    });
