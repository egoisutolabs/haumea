// A tool whose `run` is an Effect: its arguments, the services it gets, and what each way it ends means to the
// agent and to the host: a declared failure, a defect, a deadline and an interruption.
import { it } from "@effect/vitest";
import {
    Context,
    Data,
    Deferred,
    Effect,
    Exit,
    Fiber,
    Layer,
    Schema,
} from "effect";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import { CurrentTicket, ToolCall } from "../../src/plugin.ts";
import { callTool, loadPlugin, runTool } from "../../src/testing.ts";

class Rota extends Context.Service<
    Rota,
    { readonly onCall: (team: string) => Effect.Effect<string, RotaDown> }
>()("test/Rota") {}

class RotaDown extends Data.TaggedError("RotaDown")<{
    readonly message: string;
}> {}

class WriteLost extends Data.TaggedError("WriteLost")<{
    readonly message: string;
    readonly unknownOutcome: true;
}> {}

const rota = (answer: (team: string) => Effect.Effect<string, RotaDown>) =>
    Layer.succeed(Rota, { onCall: answer });

const plugin = (layer: Layer.Layer<Rota>) =>
    loadPlugin(
        (haumea) =>
            haumea.plugin({
                name: "rota",
                layer,
                tools: [
                    haumea.tool({
                        name: "rota_on_call",
                        description: "Who is on call for a team now.",
                        parameters: Schema.Struct({ team: Schema.String }),
                        readOnly: true,
                        timeoutSeconds: 5,
                        run: ({ team }) =>
                            Effect.gen(function* () {
                                const call = yield* ToolCall;
                                const ticket = yield* CurrentTicket;

                                yield* call.progress(`asking for ${team}`);

                                const person = yield* (yield* Rota).onCall(
                                    team
                                );

                                return `${person} (${call.tool} ${call.id}, ${ticket.id}, ${call.timeoutSeconds}s)`;
                            }),
                    }),
                    haumea.tool({
                        name: "rota_swap",
                        description: "Swap two people.",
                        parameters: Schema.Struct({}),
                        run: () =>
                            Effect.fail(
                                new WriteLost({
                                    message:
                                        "The rota did not confirm the swap.",
                                    unknownOutcome: true,
                                })
                            ),
                    }),
                    haumea.tool({
                        name: "rota_broken",
                        description: "A tool with a bug.",
                        parameters: Schema.Struct({}),
                        run: () => Effect.die(new Error("a bug in the plugin")),
                    }),
                ],
            }),
        { name: "rota" }
    );

describe("a tool whose run is an Effect", () => {
    it.effect(
        "decodes its arguments, and reads its Layer, the call and the Ticket as services",
        () =>
            Effect.gen(function* () {
                const loaded = yield* plugin(
                    rota((team) => Effect.succeed(`${team}: Alice`))
                );

                const output = yield* callTool(
                    loaded,
                    "rota_on_call",
                    { team: "payments" },
                    "call-7"
                );

                expect(output).toMatchObject({
                    isError: false,
                    text: "payments: Alice (rota_on_call call-7, test-ticket, 5s)",
                });

                const refused = yield* callTool(loaded, "rota_on_call", {
                    team: 7,
                });

                expect(refused.isError).toBe(true);
                expect(refused.text).toContain(
                    "The arguments of rota_on_call are not valid"
                );
            })
    );

    it.effect(
        "turns a declared failure into an error result with the error's message and its tag",
        () =>
            Effect.gen(function* () {
                const loaded = yield* plugin(
                    rota(() =>
                        Effect.fail(
                            new RotaDown({ message: "The rota is down." })
                        )
                    )
                );

                const output = yield* callTool(loaded, "rota_on_call", {
                    team: "payments",
                });

                expect(output).toMatchObject({
                    isError: true,
                    text: "The rota is down.",
                    data: { error: { tag: "RotaDown" } },
                });
                expect(output.unknownOutcome).toBeUndefined();

                // The typed run keeps the error as the class the plugin declared.
                const failure = yield* runTool(loaded, "rota_on_call", {
                    team: "payments",
                }).pipe(Effect.flip);

                expect(failure).toBeInstanceOf(RotaDown);
                expect(failure._tag).toBe("RotaDown");
            })
    );

    it.effect(
        "records a declared failure that says so as an unknown outcome, and a defect as one too",
        () =>
            Effect.gen(function* () {
                const loaded = yield* plugin(rota(() => Effect.succeed("x")));

                expect(yield* callTool(loaded, "rota_swap", {})).toMatchObject({
                    isError: true,
                    unknownOutcome: true,
                    text: "The rota did not confirm the swap.",
                    data: { error: { tag: "WriteLost" } },
                });

                expect(
                    yield* callTool(loaded, "rota_broken", {})
                ).toMatchObject({
                    isError: true,
                    unknownOutcome: true,
                    text: "rota_broken failed inside the plugin; its outcome is unknown; the cause is in haumea's log",
                });

                const exit = yield* runTool(loaded, "rota_broken", {}).pipe(
                    Effect.exit
                );

                expect(Exit.hasDies(exit)).toBe(true);
            })
    );

    it.effect(
        "interrupts the fiber at the deadline: the finalizer runs and the outcome is unknown",
        () =>
            Effect.gen(function* () {
                const finalized = yield* Deferred.make<string>();

                const loaded = yield* plugin(
                    rota(() =>
                        Effect.never.pipe(
                            Effect.onInterrupt(() =>
                                Deferred.succeed(finalized, "interrupted")
                            )
                        )
                    )
                );

                const call = yield* Effect.forkChild(
                    callTool(loaded, "rota_on_call", {
                        team: "payments",
                    })
                );

                yield* TestClock.adjust("4 seconds");
                expect(yield* Deferred.isDone(finalized)).toBe(false);

                yield* TestClock.adjust("2 seconds");

                expect(yield* Fiber.join(call)).toMatchObject({
                    isError: true,
                    unknownOutcome: true,
                    text: "rota_on_call did not answer in time. Deadline passed after 5 seconds; its outcome is unknown",
                });
                expect(yield* Deferred.await(finalized)).toBe("interrupted");
            })
    );

    it.effect(
        "interrupts the fiber when the caller stops: a stop of the Ticket is an interruption",
        () =>
            Effect.gen(function* () {
                const started = yield* Deferred.make<void>();
                const finalized = yield* Deferred.make<string>();

                const loaded = yield* plugin(
                    rota(() =>
                        Deferred.succeed(started, undefined).pipe(
                            Effect.andThen(Effect.never),
                            Effect.onInterrupt(() =>
                                Deferred.succeed(finalized, "interrupted")
                            )
                        )
                    )
                );

                const call = yield* Effect.forkChild(
                    callTool(loaded, "rota_on_call", {
                        team: "payments",
                    })
                );

                yield* Deferred.await(started);
                yield* Fiber.interrupt(call);

                expect(yield* Deferred.await(finalized)).toBe("interrupted");
            })
    );
});
