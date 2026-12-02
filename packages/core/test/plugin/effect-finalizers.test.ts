// The finalizers of one run of a plugin's Effect have a deadline of their own (five seconds, as the close of a
// plugin's Layer has): one that hangs does not hold a tool call past it. The call then has an unknown outcome,
// and the log names the plugin.
import { it } from "@effect/vitest";
import { Clock, Effect, Fiber, Logger, References, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { callTool, loadPlugin } from "../../src/testing.ts";

const stuck = loadPlugin(
    (haumea) =>
        haumea.plugin({
            name: "stuck",
            tools: [
                haumea.tool({
                    name: "stuck_release",
                    description: "It answers, and its release never ends.",
                    parameters: Schema.Struct({}),
                    readOnly: true,
                    run: () =>
                        Effect.as(
                            Effect.addFinalizer(() => Effect.never),
                            "done"
                        ),
                }),
                haumea.tool({
                    name: "stuck_both",
                    description:
                        "It never answers, and its release never ends.",
                    parameters: Schema.Struct({}),
                    timeoutSeconds: 5,
                    run: () =>
                        Effect.andThen(
                            Effect.addFinalizer(() => Effect.never),
                            Effect.never
                        ),
                }),
                haumea.tool({
                    name: "stuck_not",
                    description: "Its release takes two seconds.",
                    parameters: Schema.Struct({}),
                    readOnly: true,
                    run: () =>
                        Effect.as(
                            Effect.addFinalizer(() =>
                                Effect.sleep("2 seconds")
                            ),
                            "done"
                        ),
                }),
            ],
        }),
    { name: "stuck" }
);

/**
 * Wait for a call while the test's clock moves in steps of a second, and answer its result with the time it took
 * on that clock. Between two steps the fibers of the run get their turn, so each sleep starts when its work does.
 */
const timed = <A, E>(call: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(call);

        const settle = Effect.promise(
            () => new Promise<void>((resolve) => setImmediate(resolve))
        );

        yield* settle;

        while (fiber.pollUnsafe() === undefined) {
            yield* TestClock.adjust("1 second");
            yield* settle;
        }

        return {
            output: yield* Fiber.join(fiber),
            seconds: (yield* Clock.currentTimeMillis) / 1_000,
        };
    });

it.effect(
    "ends a call whose finalizer hangs after five seconds, as an unknown outcome, and names the plugin in the log",
    () =>
        Effect.gen(function* () {
            const lines: Array<string> = [];

            const kept = Logger.make<unknown, void>(({ message, fiber }) => {
                lines.push(
                    JSON.stringify([
                        message,
                        fiber.getRef(References.CurrentLogAnnotations),
                    ])
                );
            });

            const plugin = yield* stuck;

            const { output, seconds } = yield* timed(
                callTool(plugin, "stuck_release", {})
            ).pipe(Effect.provide(Logger.layer([kept])));

            // The tool answered at once, and its release never ends: the call waits five seconds, and no more.
            expect(seconds).toBe(5);
            expect(output).toMatchObject({
                isError: true,
                unknownOutcome: true,
                text: "stuck_release failed inside the plugin; its outcome is unknown; the cause is in haumea's log",
            });

            const logged = lines.join("\n");

            expect(logged).toContain(
                "a plugin's finalizer did not end in time; the run goes on without it"
            );
            expect(logged).toContain('"plugin":"stuck"');
        })
);

it.effect(
    "holds a call past its deadline for at most the finalizers' five seconds",
    () =>
        Effect.gen(function* () {
            const plugin = yield* stuck;

            const { output, seconds } = yield* timed(
                callTool(plugin, "stuck_both", {})
            );

            // The tool's deadline of five seconds, then the deadline of its finalizers.
            expect(seconds).toBe(10);
            expect(output).toMatchObject({
                isError: true,
                unknownOutcome: true,
                text: "stuck_both did not answer in time. Deadline passed after 5 seconds; its outcome is unknown",
            });
        })
);

it.effect("waits for a finalizer that ends within the deadline", () =>
    Effect.gen(function* () {
        const plugin = yield* stuck;

        const { output, seconds } = yield* timed(
            callTool(plugin, "stuck_not", {})
        );

        expect(seconds).toBe(2);
        expect(output).toMatchObject({ isError: false, text: "done" });
    })
);
