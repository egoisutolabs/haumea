// Tests of a plugin's tool: what the model gets of it, and what each kind of answer means to the host.
import { Context, Effect, Logger, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { HOST_TOOL_PREFIX } from "../../src/agent/tool.ts";
import { hostTools } from "../../src/executor/host/tools.ts";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { hostWork, type Work } from "../../src/plugins/work.ts";
import { pluginTool, type PluginToolAnswer } from "../../src/plugins/tool.ts";

describe("a plugin's tool", () => {
    const tool = (
        run: (args: { readonly host: string }) => Work<PluginToolAnswer>
    ) =>
        pluginTool({
            name: "ping",
            description: "Ping a host.",
            parameters: Schema.Struct({ host: Schema.String }),
            run,
        });

    it("gives the model the JSON Schema of its parameters, and the text it answers", async () => {
        const ping = tool(({ host }) => Effect.succeed(`${host} is up`));

        expect(ping.parameters).toMatchObject({
            type: "object",
            properties: { host: { type: "string" } },
            required: ["host"],
        });
        expect(await Effect.runPromise(ping.run({ host: "db1" }))).toEqual({
            text: "db1 is up",
            isError: false,
            terminate: false,
        });
    });

    it("gives the model the fields of a Schema that has a name, and of a Schema.Class", () => {
        const named = pluginTool({
            name: "ping",
            description: "Ping a host.",
            parameters: Schema.Struct({ host: Schema.String }).annotate({
                identifier: "PingArgs",
            }),
            run: () => Effect.succeed(""),
        });

        // The fields are at the top, where a model and `haumea tools` read them; the definitions stay.
        expect(named.parameters).toMatchObject({
            type: "object",
            properties: { host: { type: "string" } },
            required: ["host"],
            $defs: { PingArgs: { type: "object", required: ["host"] } },
        });
        expect(named.parameters["$ref"]).toBeUndefined();

        class PingArgs extends Schema.Class<PingArgs>("PingArgs")({
            host: Schema.String,
        }) {}

        // A `Schema.Class` lists its arguments the same way.
        expect(
            pluginTool({
                name: "ping",
                description: "Ping a host.",
                parameters: PingArgs,
                run: () => Effect.succeed(""),
            }).parameters
        ).toMatchObject({
            type: "object",
            properties: { host: { type: "string" } },
            required: ["host"],
        });
    });

    it("keeps the names of haumea's own tools in the namespace that no outside tool can take", () => {
        for (const name of hostTools.names)
            expect(name.startsWith(HOST_TOOL_PREFIX)).toBe(true);
    });

    it("does not run with arguments that do not decode, and says why", async () => {
        let ran = false;

        const ping = tool(() =>
            Effect.sync(() => {
                ran = true;

                return "";
            })
        );

        const output = await Effect.runPromise(ping.run({ host: 7 }));

        expect(ran).toBe(false);
        expect(output.isError).toBe(true);
        expect(output.text).toContain("The arguments of ping are not valid");
    });

    it("takes a failure that changed nothing as an error, and a throw as an unknown outcome", async () => {
        const clean = tool(() =>
            Effect.succeed({ text: "no such host", isError: true })
        );

        const broken = tool(() => {
            throw new Error("socket closed");
        });

        expect(await Effect.runPromise(clean.run({ host: "x" }))).toEqual({
            text: "no such host",
            isError: true,
            terminate: false,
        });

        const unsure = tool(() =>
            Effect.succeed({ text: "sent, no answer", unknownOutcome: true })
        );

        // Nobody can vouch for it: it is no success that a Report can cite.
        expect(
            await Effect.runPromise(unsure.run({ host: "x" }))
        ).toMatchObject({
            text: "sent, no answer",
            isError: true,
            unknownOutcome: true,
        });
        expect(
            await Effect.runPromise(broken.run({ host: "x" }))
        ).toMatchObject({
            isError: true,
            unknownOutcome: true,
            text: expect.stringContaining("failed inside the plugin"),
        });
    });

    it("takes each way an Effect ends: a value, a failure, a defect", async () => {
        const fine = tool(() => Effect.succeed("up"));
        const failed = tool(() => hostWork(Effect.fail("no route")));
        const died = tool(() => Effect.die(new Error("bug")));

        expect(await Effect.runPromise(fine.run({ host: "x" }))).toMatchObject({
            text: "up",
            isError: false,
        });

        for (const broken of [failed, died])
            expect(
                await Effect.runPromise(broken.run({ host: "x" }))
            ).toMatchObject({
                isError: true,
                unknownOutcome: true,
                text: expect.stringContaining("failed inside the plugin"),
            });
    });

    it("takes an answer that is no text as a failed call that names what came, and logs it one time", async () => {
        const logged: Array<string> = [];

        const logger = Logger.layer([
            Logger.make(({ message }) => {
                logged.push(String(message));
            }),
        ]);

        // SAFETY: JavaScript can succeed with anything; the types refuse these answers.
        const answering = <Answered>(answer: Answered) =>
            Effect.runPromise(
                tool(() => Effect.succeed(answer as never))
                    .run({ host: "x" })
                    .pipe(Effect.provide(logger))
            );

        expect(await answering(undefined)).toEqual({
            text: "ping answered undefined, not a text",
            isError: true,
            terminate: false,
        });
        expect(logged).toHaveLength(1);
        expect((await answering(null)).text).toBe(
            "ping answered null, not a text"
        );
        expect((await answering(7)).text).toBe(
            "ping answered number, not a text"
        );
        expect((await answering(["up"])).text).toBe(
            "ping answered array, not a text"
        );
        expect(await answering({ text: 7 })).toMatchObject({
            text: "ping answered object, not a text",
            isError: true,
        });
        expect((await answering({ text: 7 })).unknownOutcome).toBeUndefined();
        expect(logged).toHaveLength(6);
    });

    it("gives an Effect of a plugin no service of the host", async () => {
        class HostSecret extends Context.Service<HostSecret, string>()(
            "test/HostSecret"
        ) {}

        // The tool as a plugin gives it: `haumea.tool` binds its Effect to the plugin's host, which confines it.
        const plugin = loadedPlugin(
            "reach",
            API.plugin({
                tools: [
                    API.tool({
                        name: "ping",
                        description: "Ping a host.",
                        parameters: Schema.Struct({ host: Schema.String }),
                        // SAFETY: JavaScript can ask for a service that no type gives it.
                        run: () =>
                            Effect.map(
                                Effect.serviceOption(HostSecret),
                                (found) => `host service: ${found._tag}`
                            ) as Effect.Effect<string>,
                    }),
                ],
            })
        );

        const [reaching] = plugin.tools;

        if (reaching === undefined) throw new Error("no tool");

        const output = await Effect.runPromise(
            reaching
                .run({ host: "x" })
                .pipe(Effect.provideService(HostSecret, "s3cret"))
        );

        expect(output.text).toBe("host service: None");
    });
});
