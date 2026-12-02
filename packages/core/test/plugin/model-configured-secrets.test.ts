// Owns regressions for handed credentials in the failure of configured parts that do not pass their checks.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { loadPlugins } from "../../src/plugins/load.ts";

it.each(["apiKey", "header"])(
    "hides a handed model credential in the failure that names a conflicting configured %s",
    async (field) => {
        const secret = field === "apiKey" ? "key4" : "head4";

        const error = await Effect.runPromise(
            loadPlugins({
                files: [],
                bundled: [
                    {
                        name: "private",
                        plugin: (h) =>
                            h.configure({
                                settings: h.Settings()(
                                    "private",
                                    h.Schema.Struct({})
                                ),
                                make: () =>
                                    h.plugin({
                                        name: secret,
                                        models: [
                                            {
                                                name: "endpoint",
                                                model: "answer",
                                                apiKey: "key4",
                                                headers: { "x-key": "head4" },
                                                url: "https://example.test/v1",
                                            },
                                        ],
                                    }),
                            }),
                    },
                ],
                reserved: new Set(),
                settings: {},
                handed: // The config read both values from `env:` references of this plugin's settings.
                    {
                        plugin: () => [
                            { name: "KEY", value: "key4" },
                            { name: "HEAD", value: "head4" },
                        ],
                        command: [],
                    },
            }).pipe(Effect.flip)
        );

        expect(error.message).toContain("did not load");
        expect(error.message).not.toContain(secret);
        expect(error.message).toContain("redacted");
    }
);

it("names a plain model key in the failure: a value the host did not hand out is no secret", async () => {
    const error = await Effect.runPromise(
        loadPlugins({
            files: [],
            bundled: [
                {
                    name: "private",
                    plugin: (h) =>
                        h.configure({
                            settings: h.Settings()(
                                "private",
                                h.Schema.Struct({})
                            ),
                            make: () =>
                                h.plugin({
                                    name: "none",
                                    models: [
                                        {
                                            name: "endpoint",
                                            model: "answer",
                                            apiKey: "none",
                                            url: "https://example.test/v1",
                                        },
                                    ],
                                }),
                        }),
                },
            ],
            reserved: new Set(),
            settings: {},
        }).pipe(Effect.flip)
    );

    expect(error.message).toContain("cannot change its name to none");
});
