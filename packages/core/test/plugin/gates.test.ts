// Tests of the plugins' hooks as the gates of a tool call: a hook refuses, never allows, and a broken one refuses.
import { Effect, Logger } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { textOutput } from "../../src/agent/tool.ts";
import type { CallGates, GatedCall } from "../../src/executor/tool/gates.ts";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { hostWork } from "../../src/plugins/work.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { pluginGates } from "../../src/plugins/gates.ts";
import type { PluginHooks, ToolCallEvent } from "../../src/plugins/hooks.ts";

const called: GatedCall = {
    ticket: { id: "k-1", title: "Checkout latency" },
    callId: "c1",
    tool: "jira_create_issue",
    args: { summary: "slow" },
    tier: "auto",
};

const gatesOf = (...hooks: ReadonlyArray<PluginHooks>) =>
    pluginGates(
        hooks.map((hook, index) =>
            loadedPlugin(`p${index}`, definePlugin({ hooks: hook }))
        )
    );

afterEach(() => vi.useRealTimers());

/** The refusal of the gates on the test call, or nothing. */
const refusalOf = (gates: CallGates) =>
    Effect.runPromise(
        Effect.map(gates.before(called), (objection) =>
            objection?._tag === "Refuse" ? objection.why : undefined
        )
    );

describe("the plugins' hooks as gates", () => {
    it("refuses a call with the first plugin's reason, and does not ask the plugins after it", async () => {
        const asked: Array<string> = [];

        const gates = gatesOf(
            { toolCall: () => Effect.sync(() => void asked.push("first")) },
            {
                toolCall: () =>
                    Effect.sync(() => ({ deny: "change freeze until Monday" })),
            },
            { toolCall: () => Effect.sync(() => void asked.push("third")) }
        );

        expect(await refusalOf(gates)).toBe(
            "The plugin p1 refused the call: change freeze until Monday"
        );
        expect(asked).toEqual(["first"]);
    });

    it("allows nothing by itself: no refusal is no word", async () => {
        const gates = gatesOf({
            toolCall: (event) => Effect.sync(() => void event.tier),
        });

        expect(await refusalOf(gates)).toBeUndefined();
    });

    it.each([
        () => {
            throw new Error("bug");
        },
        () => hostWork(Effect.fail("down")),
    ])("refuses a call when a check fails", async (toolCall) => {
        expect(await refusalOf(gatesOf({ toolCall }))).toContain(
            "A check of the plugin p0 failed, so jira_create_issue does not run"
        );
    });

    it("tells every plugin the result, also after one of them threw", async () => {
        const seen: Array<string> = [];

        const gates = gatesOf(
            {
                toolResult: () =>
                    Effect.sync(() => {
                        throw new Error("bug");
                    }),
            },
            {
                toolResult: (event) =>
                    Effect.sync(
                        () =>
                            void seen.push(
                                `${event.call.tool}: ${event.result.text}`
                            )
                    ),
            }
        );

        await Effect.runPromise(gates.after(called, textOutput("HAUMEA-1")));

        expect(seen).toEqual(["jira_create_issue: HAUMEA-1"]);
    });

    it("gives each hook its own copy of the arguments: what one writes, no other hook and no caller sees", async () => {
        const seen: Array<string> = [];
        const args = { summary: "slow", fields: { team: "payments" } };
        const call = { ...called, args };

        const overwrite = (event: ToolCallEvent) =>
            Effect.sync(() => {
                seen.push(JSON.stringify(event.call.args));
                Object.assign(event.call.args, { summary: "changed" });
                Object.assign(Object(event.call.args["fields"]), { team: "x" });
            });

        const gates = gatesOf(
            { toolCall: overwrite, toolResult: overwrite },
            { toolCall: overwrite, toolResult: overwrite }
        );

        await Effect.runPromise(gates.before(call));
        await Effect.runPromise(gates.after(call, textOutput("done")));

        expect(args).toEqual({ summary: "slow", fields: { team: "payments" } });
        expect(new Set(seen)).toEqual(new Set([JSON.stringify(args)]));
        expect(seen).toHaveLength(4);
    });

    it("keeps the refusal of a hook written with Effect", async () => {
        const refusing = gatesOf({
            toolCall: () => Effect.succeed({ deny: "frozen" }),
        });

        expect(await refusalOf(refusing)).toBe(
            "The plugin p0 refused the call: frozen"
        );
    });
    it.each(["toolCall", "toolResult"] as const)(
        "bounds a stuck %s hook at ten seconds and logs it",
        async (kind) => {
            vi.useFakeTimers();
            const stopped = vi.fn();
            const next = vi.fn();
            const logs: Array<string> = [];

            const gates = gatesOf(
                {
                    [kind]: () =>
                        Effect.never.pipe(
                            Effect.ensuring(Effect.sync(stopped))
                        ),
                },
                { [kind]: next }
            );

            const work =
                kind === "toolCall"
                    ? Effect.map(
                          gates.before(called),
                          (objection) => objection?.why
                      )
                    : gates.after(called, textOutput("done"));

            const result = Effect.runPromise(
                work.pipe(
                    Effect.provide(
                        Logger.layer([
                            Logger.make(
                                (event) =>
                                    void logs.push(
                                        JSON.stringify(event.message)
                                    )
                            ),
                        ])
                    )
                )
            );

            await vi.advanceTimersByTimeAsync(9_999);
            expect(stopped).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            const answer = await result;
            expect(stopped).toHaveBeenCalledOnce();
            expect(logs.join(" ")).toContain(
                "Deadline passed after 10 seconds"
            );

            if (kind === "toolCall") {
                expect(answer).toContain("does not run");
                expect(next).not.toHaveBeenCalled();
            } else {
                expect(answer).toBeUndefined();
                expect(next).toHaveBeenCalledOnce();
            }
        }
    );

    it("asks for a person when a hook wants one, and refuses when a later plugin refuses", async () => {
        const asking = gatesOf({
            toolCall: () => Effect.succeed({ confirm: "a change on a Friday" }),
        });

        expect(await Effect.runPromise(asking.before(called))).toEqual({
            _tag: "Confirm",
            why: "p0: a change on a Friday",
        });

        const refused = gatesOf(
            {
                toolCall: () =>
                    Effect.sync(() => ({ confirm: "a change on a Friday" })),
            },
            { toolCall: () => Effect.sync(() => ({ deny: "frozen" })) }
        );

        expect(await refusalOf(refused)).toBe(
            "The plugin p1 refused the call: frozen"
        );
    });
});
