// The public helper applies the real tool rules before any hook or tool runs.
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
    guardToolCall,
    loadPlugin,
    run as runEffect,
} from "../../src/testing.ts";
import type { HooksDefinition } from "../../src/plugin.ts";
import type { ToolRule } from "../../src/core/policy/config.ts";

type Hooks = HooksDefinition<
    Effect.Effect<{ deny: string } | { confirm: string } | void, unknown>,
    Effect.Effect<void, unknown>,
    Effect.Effect<void, unknown>
>;

const fixture = async (hooks: Hooks = {}) => {
    const run = vi.fn(() => Effect.succeed("done"));

    const plugin = await runEffect(
        loadPlugin((api) =>
            api.plugin({
                tools: [
                    api.tool({
                        name: "files_read",
                        description: "Read a path.",
                        parameters: api.Schema.Struct({
                            path: api.Schema.String,
                        }),
                        readOnly: true,
                        run,
                    }),
                ],
                hooks: api.hooks(hooks),
            })
        )
    );

    return { plugin, run };
};

const read: ToolRule = {
    tool: "files_*",
    args: { path: "docs/*" },
    tier: "read",
};

const call = (tools: ReadonlyArray<ToolRule>, path = "docs/start") => ({
    policy: { tools },
    tool: "files_read",
    args: { path },
});

describe("guardToolCall", () => {
    it("runs a matched read and reports its output to the hooks", async () => {
        const notice = vi.fn();
        const { plugin, run } = await fixture({ toolResult: notice });
        expect(
            await runEffect(guardToolCall(plugin, call([read])))
        ).toMatchObject({
            tier: "read",
            output: { text: "done", isError: false },
        });
        expect(run).toHaveBeenCalledOnce();
        expect(notice).toHaveBeenCalledOnce();
    });

    it("does not trust a readOnly claim when no rule matches, or ask hooks", async () => {
        const check = vi.fn(() => Effect.void);
        const { plugin, run } = await fixture({ toolCall: check });
        expect(await runEffect(guardToolCall(plugin, call([])))).toEqual({
            tier: "deny",
        });
        expect(run).not.toHaveBeenCalled();
        expect(check).not.toHaveBeenCalled();
    });

    it.each(["docs/nested/secret", "docs/start\nsecret", "other/start"])(
        "denies the unmatched path %s",
        async (path) => {
            const { plugin, run } = await fixture();
            expect(
                await runEffect(guardToolCall(plugin, call([read], path)))
            ).toEqual({
                tier: "deny",
            });
            expect(run).not.toHaveBeenCalled();
        }
    );

    it("uses the first matching rule and the host's nested argument facts", async () => {
        const { plugin, run } = await fixture();

        const deny: ToolRule = {
            tool: "files_*",
            args: { "target.path": "docs/**" },
            tier: "deny",
        };

        expect(
            await runEffect(
                guardToolCall(plugin, {
                    ...call([deny, read]),
                    args: {
                        path: "docs/start",
                        target: { path: "docs/private/key" },
                    },
                })
            )
        ).toEqual({ tier: "deny" });
        expect(run).not.toHaveBeenCalled();
    });

    it("keeps a hook refusal and can isolate a test from hooks", async () => {
        const { plugin, run } = await fixture({
            toolCall: () => Effect.succeed({ deny: "frozen" }),
        });

        expect(
            await runEffect(guardToolCall(plugin, call([read])))
        ).toMatchObject({
            tier: "read",
            refusal: expect.stringContaining("frozen"),
        });
        expect(run).not.toHaveBeenCalled();
        expect(
            await runEffect(
                guardToolCall(plugin, { ...call([read]), hooks: false })
            )
        ).toMatchObject({
            tier: "read",
            output: { text: "done" },
        });
    });

    it("fails closed when a hook breaks", async () => {
        const { plugin, run } = await fixture({
            toolCall: () =>
                Effect.sync(() => {
                    throw new Error("broken");
                }),
        });

        expect(
            await runEffect(guardToolCall(plugin, call([read])))
        ).toMatchObject({
            tier: "read",
            refusal: expect.stringContaining("failed"),
        });
        expect(run).not.toHaveBeenCalled();
    });

    it("runs auto but leaves confirm unrun after asking hooks", async () => {
        const check = vi.fn(() => Effect.void);
        const { plugin, run } = await fixture({ toolCall: check });
        expect(
            await runEffect(
                guardToolCall(plugin, call([{ ...read, tier: "confirm" }]))
            )
        ).toEqual({ tier: "confirm" });
        expect(check).toHaveBeenCalledOnce();
        expect(run).not.toHaveBeenCalled();
        expect(
            await runEffect(
                guardToolCall(plugin, call([{ ...read, tier: "auto" }]))
            )
        ).toMatchObject({
            tier: "auto",
            output: { text: "done" },
        });
    });

    it.each(["write", "allow", undefined])(
        "refuses a rule with the tier %j, which does not exist, and does not run the tool",
        async (tier) => {
            const { plugin, run } = await fixture();

            // SAFETY: a test in plain JavaScript has no types, so any text can stand where a tier belongs.
            const tools = [
                { tool: "files_read", tier },
            ] as ReadonlyArray<ToolRule>;

            await expect(
                runEffect(guardToolCall(plugin, call(tools)))
            ).rejects.toThrow(
                `The tool rule policy.tools[0] has the tier ${JSON.stringify(tier)}, which does not exist. The tiers are read, auto, confirm and deny.`
            );
            expect(run).not.toHaveBeenCalled();
        }
    );

    it("refuses a rule with a field the Policy does not have, as the config does", async () => {
        const { plugin, run } = await fixture();

        // SAFETY: a test in plain JavaScript can misspell a field.
        const tools = [
            { tool: "files_read", tier: "read", arg: { path: "docs/*" } },
        ] as never;

        await expect(
            runEffect(guardToolCall(plugin, call(tools)))
        ).rejects.toThrow(
            'The tool rules of the test\'s policy are not valid: Expected no excess property at policy.tools[0]["arg"]'
        );
        expect(run).not.toHaveBeenCalled();
    });

    it("fails a call whose tool answers a number instead of a text, and says what it answered", async () => {
        // SAFETY: a plugin in plain JavaScript can answer what the type forbids.
        const count: () => Effect.Effect<string> = (() =>
            Effect.succeed(42)) as never;

        const plugin = await runEffect(
            loadPlugin((api) =>
                api.plugin({
                    name: "counter",
                    tools: [
                        api.tool({
                            name: "files_count",
                            description: "Count files.",
                            parameters: api.Schema.Struct({}),
                            run: count,
                        }),
                    ],
                })
            )
        );

        const result = await runEffect(
            guardToolCall(plugin, {
                policy: { tools: [{ tool: "files_count", tier: "read" }] },
                tool: "files_count",
                args: {},
            })
        );

        expect(result.output).toMatchObject({
            text: "files_count answered number, not a text",
            isError: true,
        });
        expect(result.output?.unknownOutcome).not.toBe(true);
    });

    it("names a missing tool", async () => {
        const { plugin } = await fixture();
        await expect(
            runEffect(
                guardToolCall(plugin, { ...call([read]), tool: "absent" })
            )
        ).rejects.toThrow("No plugin of this test has the tool absent");
    });
});
