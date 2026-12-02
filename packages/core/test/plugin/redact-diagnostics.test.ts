// Owns checks that every host plugin diagnostic uses the redactor of the plugin's own secrets.
import { Effect, Layer, Logger } from "effect";
import { expect, it } from "vitest";
import { textOutput } from "../../src/agent/tool.ts";
import { activityNotice } from "../../src/plugins/activity/notify.ts";
import { pluginGates } from "../../src/plugins/gates.ts";
import { PluginLifecycle } from "../../src/plugins/lifecycle.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { configured, secret } from "../support/plugin/redact.ts";

it.each(
    (
        ["toolCall", "toolResult", "activity", "stop", "reconcile"] as const
    ).flatMap((kind) =>
        [secret, "abc12", "7k2q"].map((endpoint) => ({ kind, endpoint }))
    )
)(
    "redacts the plugin's own $endpoint in $kind diagnostics, and not the key that only haumea holds",
    async ({ kind, endpoint }) => {
        const fail = () => {
            throw new Error(`unavailable: ${endpoint}; MODEL_SECRET_456`);
        };

        const plugins = await configured(
            (h) =>
                h.plugin({
                    hooks: h.hooks(
                        kind === "stop" || kind === "reconcile"
                            ? {}
                            : { [kind]: () => Effect.sync(fail) }
                    ),
                    start: Effect.addFinalizer(() => Effect.sync(fail)),
                    tools: [
                        h.tool({
                            name: "read",
                            description: "Read",
                            parameters: h.anySettings,
                            run: () => Effect.succeed("ok"),
                            reconcile: fail,
                        }),
                    ],
                }),
            endpoint
        );

        const logs: string[] = [];
        const gates = pluginGates(plugins);

        const call = {
            ticket: { id: "t", title: "Check" },
            callId: "c",
            tool: "read",
            args: {},
            tier: "read" as const,
        };

        const work = Effect.gen(function* () {
            if (kind === "toolCall") {
                const word = yield* gates.before(call);
                expect(word?._tag).toBe("Refuse");
                expect(word?.why).not.toContain(endpoint);
            } else if (kind === "toolResult")
                yield* gates.after(call, textOutput("ok"));
            else if (kind === "activity")
                yield* activityNotice(plugins, {
                    id: "entry",
                    at: 0,
                    kind: "report",
                    state: "ready",
                    title: "Report",
                    text: "Done",
                    ticketId: "t",
                });
            else if (kind === "reconcile") {
                const tool = plugins[0]?.tools[0];
                expect(tool?.reconcile).toBeDefined();

                if (tool?.reconcile)
                    expect(
                        yield* tool.reconcile({}, { id: "c" })
                    ).toBeUndefined();
            } else
                yield* Effect.scoped(
                    Layer.build(
                        PluginLifecycle.pipe(
                            Layer.provide(Layer.succeed(Plugins, plugins))
                        )
                    )
                );
        });

        await Effect.runPromise(
            work.pipe(
                Effect.provide(
                    Logger.layer([
                        Logger.make(
                            (event) =>
                                void logs.push(JSON.stringify(event.message))
                        ),
                    ])
                )
            )
        );
        expect(logs.join(" ")).toContain("unavailable");
        expect(logs.join(" ")).toContain("[redacted:env:PRIVATE_ENDPOINT]");
        expect(logs.join(" ")).not.toContain(endpoint);
        // The host never handed the main model's key to this plugin, so it is ordinary text in its failure.
        expect(logs.join(" ")).toContain("MODEL_SECRET_456");
    }
);

it("redacts a start failure before it reaches the caller's diagnostics", async () => {
    const plugins = await configured((h) =>
        h.plugin({
            start: Effect.sync(() => {
                throw new Error(secret);
            }),
        })
    );

    await expect(
        Effect.runPromise(
            Effect.scoped(
                Layer.build(
                    PluginLifecycle.pipe(
                        Layer.provide(Layer.succeed(Plugins, plugins))
                    )
                )
            )
        )
    ).rejects.toThrow("[redacted:env:PRIVATE_ENDPOINT]");
});
