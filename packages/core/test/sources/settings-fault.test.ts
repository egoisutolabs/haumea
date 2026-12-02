// Tests of what a person reads when the settings of a Source do not decode: plain sentences that name the place in
// the config, never the Schema's own error text, and never a value.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { defineSource } from "../../src/sources/kind.ts";

const Relay = defineSource({
    kind: "relay",
    description: "A relay.",
    settings: Schema.Struct({
        secret: Schema.String,
        retries: Schema.optionalKey(Schema.Number),
        // A check that the JSON Schema of the settings does not carry.
        path: Schema.optionalKey(
            Schema.String.check(
                Schema.makeFilter((text) =>
                    text.startsWith("/")
                        ? undefined
                        : "a path that starts with /"
                )
            )
        ),
    }),
    make: () => ({
        scope: () => ({ listened: true, observed: true }),
        notes: "",
    }),
});

const failure = (settings: Readonly<Record<string, Schema.Json>>) =>
    Effect.runPromise(Effect.flip(Relay.load("ci", settings))).then(
        (error) => error.message
    );

it("names each mistake by its place in the config, in the words of every config mistake", async () => {
    const message = await failure({ secrt: "hunter2-value", retries: "3" });

    expect(message).toBe(
        "The settings of relay Source ci are not valid: " +
            "`sources.ci.settings.secrt` is not a setting of a relay Source. Did you mean `secret`? Its settings are: secret, retries, path. " +
            "`sources.ci.settings.retries` must be a number, and it is a text. " +
            "`sources.ci.settings.secret` is missing: a relay Source needs it."
    );
    expect(message).not.toContain("hunter2-value");
});

it("never prints the Schema's own error, also for a check that only the Schema knows", async () => {
    const message = await failure({ secret: "s", path: "hooks" });

    expect(message).toContain(
        "The settings of relay Source ci are not valid: `sources.ci.settings.path`"
    );
    expect(message).not.toContain("SchemaError");

    expect(await failure({})).not.toContain("SchemaError");
});
