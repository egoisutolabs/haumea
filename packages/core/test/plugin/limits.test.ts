// A call is interrupted at its deadline and when its caller is interrupted: the plugin's Effect stops, and its
// finalizers run.
import { Effect, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type BoundTool, pluginTool } from "../../src/plugins/tool.ts";

const tool = (run: BoundTool<{}>["run"], timeoutSeconds?: number) => {
    const definition: BoundTool<{}> = {
        name: "waiting",
        description: "Wait for a remote answer.",
        parameters: Schema.Struct({}),
        run,
    };

    return pluginTool(
        timeoutSeconds === undefined
            ? definition
            : { ...definition, timeoutSeconds }
    );
};

afterEach(() => vi.useRealTimers());

describe("plugin call limits", () => {
    it.each([undefined, 2])(
        "interrupts the call at the deadline %s and reports an unknown outcome",
        async (seconds) => {
            vi.useFakeTimers();
            let interrupted = false;

            const waiting = tool((_args, call) => {
                expect(call.id).toBe("c1");

                return Effect.never.pipe(
                    Effect.onInterrupt(() =>
                        Effect.sync(() => {
                            interrupted = true;
                        })
                    )
                );
            }, seconds);

            const result = Effect.runPromise(waiting.run({}, { id: "c1" }));
            await vi.advanceTimersByTimeAsync((seconds ?? 120) * 1_000 - 1);
            expect(interrupted).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            const output = await result;
            expect(interrupted).toBe(true);
            expect(output).toMatchObject({
                isError: true,
                unknownOutcome: true,
            });
            expect(output.text).toContain("its outcome is unknown");
            // The deadline is the host's own fact, so the agent may read it; a plugin's cause stays in the log.
            expect(output.text).toContain("did not answer in time");
        }
    );

    it.each(["deadline", "interruption"])(
        "runs the finalizers of a plugin's Effect on %s",
        async (cut) => {
            vi.useFakeTimers();
            let stopped = false;
            const controller = new AbortController();

            const waiting = tool(
                () =>
                    Effect.never.pipe(
                        Effect.ensuring(
                            Effect.sync(() => {
                                stopped = true;
                            })
                        )
                    ),
                1
            );

            const result = Effect.runPromiseExit(waiting.run({}), {
                signal: controller.signal,
            });

            await vi.advanceTimersByTimeAsync(0);

            if (cut === "deadline") await vi.advanceTimersByTimeAsync(1_000);
            else controller.abort();
            await result;
            expect(stopped).toBe(true);
        }
    );

    it("gives the signal of an interruption to a promise that takes one", async () => {
        let signal: AbortSignal | undefined;
        const controller = new AbortController();

        // What a tool writes for a client that is no Effect: `Effect.tryPromise` hands it the signal.
        const waiting = tool(() =>
            Effect.promise((given) => {
                signal = given;

                return new Promise<string>(() => {});
            })
        );

        const result = Effect.runPromiseExit(waiting.run({}), {
            signal: controller.signal,
        });

        await new Promise((resolve) => setImmediate(resolve));
        expect(signal?.aborted).toBe(false);
        controller.abort();
        expect((await result)._tag).toBe("Failure");
        expect(signal?.aborted).toBe(true);
    });

    it("answers a function that returns no Effect with the sentence that says what to write", async () => {
        // SAFETY: a JavaScript plugin can answer what no type allows.
        const plain = tool((() => "done") as never, 1);
        const output = await Effect.runPromise(plain.run({}));

        expect(output).toMatchObject({ isError: true, unknownOutcome: true });
    });

    it.each([0, -1, NaN, Infinity])(
        "rejects an invalid deadline %s",
        (seconds) => {
            expect(() => tool(() => Effect.succeed("done"), seconds)).toThrow(
                "positive finite timeoutSeconds"
            );
        }
    );
});
