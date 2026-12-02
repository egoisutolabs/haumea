// A plugin reads a cut write's receipt through a bounded callback with its original identity.
import type { ToolArgs } from "../../src/agent/tool.ts";
import { Effect, Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { type BoundTool, pluginTool } from "../../src/plugins/tool.ts";
import { hostWork } from "../../src/plugins/work.ts";

type Args = { readonly receipt: string };

const make = (reconcile: BoundTool<Args>["reconcile"], timeoutSeconds = 1) => {
    const run = vi.fn(() => Effect.succeed("write"));

    const definition = {
        name: "receipt_write",
        description: "Write with a receipt.",
        parameters: Schema.Struct({ receipt: Schema.String }),
        run,
        timeoutSeconds,
    };

    const tool = pluginTool(
        reconcile === undefined ? definition : { ...definition, reconcile }
    );

    return { tool, run };
};

const read = (
    tool: ReturnType<typeof make>["tool"],
    args: ToolArgs = { receipt: "r1" }
) => {
    if (tool.reconcile === undefined) throw new Error("missing reconciliation");

    return Effect.runPromise(tool.reconcile(args, { id: "original-call" }));
};

describe("a plugin's reconciliation", () => {
    for (const answer of ["done", "not done", undefined] as const) {
        it(`accepts ${String(answer)} without running the write`, async () => {
            const callback = vi.fn((args: Args, call: { id: string }) => {
                expect(args).toEqual({ receipt: "r1" });
                expect(call.id).toBe("original-call");

                return Effect.succeed(answer);
            });

            const { tool, run } = make(callback);
            expect(await read(tool)).toBe(answer);
            expect(callback).toHaveBeenCalledOnce();
            expect(run).not.toHaveBeenCalled();
        });
    }

    it("loads a tool with reconciliation as a plugin part", () => {
        const { tool } = make(() => Effect.succeed("done"));
        expect(
            loadedPlugin("receipts", definePlugin({ tools: [tool] })).tools
        ).toEqual([tool]);
    });

    it("leaves reconciliation absent when the author supplies none", () => {
        expect(make(undefined).tool.reconcile).toBeUndefined();
    });

    it("rejects a callback that is not a function at definition time", () => {
        // @ts-expect-error JavaScript plugins can supply a field with the wrong type.
        expect(() => make("done")).toThrow("reconcile");
    });

    it("does not call the plugin when stored arguments no longer decode", async () => {
        const callback = vi.fn(() => Effect.succeed("done" as const));
        const { tool, run } = make(callback);
        expect(await read(tool, { receipt: 9 })).toBeUndefined();
        expect(callback).not.toHaveBeenCalled();
        expect(run).not.toHaveBeenCalled();
    });

    for (const callback of [
        () => {
            throw new Error("offline");
        },
        () => hostWork(Effect.fail("offline")),
        () => Effect.die("broken"),
        // SAFETY: a JavaScript plugin can answer a plain value: it proves neither outcome.
        (() => "done") as never,
    ]) {
        it("leaves a failed read unknown without running the write", async () => {
            const { tool, run } = make(callback);
            expect(await read(tool)).toBeUndefined();
            expect(run).not.toHaveBeenCalled();
        });
    }

    it("interrupts a read at its deadline, and leaves the outcome unknown", async () => {
        let interrupted = false;

        const { tool, run } = make(
            () =>
                Effect.never.pipe(
                    Effect.onInterrupt(() =>
                        Effect.sync(() => {
                            interrupted = true;
                        })
                    )
                ),
            0.01
        );

        expect(await read(tool)).toBeUndefined();
        expect(interrupted).toBe(true);
        expect(run).not.toHaveBeenCalled();
    });

    it("treats an invalid JavaScript answer as unknown", async () => {
        // SAFETY: JavaScript plugins can answer outside the declared union.
        const { tool } = make(() => Effect.succeed("maybe" as "done"));
        expect(await read(tool)).toBeUndefined();
    });
});
