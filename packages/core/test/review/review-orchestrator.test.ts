// Regression tests from the 2026-11-06 review: evaluation-attempt identity (R5) and transcript repair (R4).
import { prompt } from "../support/prompts.ts";
import { outboxOf, sourceFacts } from "../support/ports.ts";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Ref } from "effect";
import {
    LanguageModel,
    Prompt as PromptModule,
    type Prompt,
    type Response,
} from "effect/ai";
import { Journal, MemoryJournal } from "../../src/agent/journal.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { type Candidate } from "../../src/core/ports.ts";
import { Llm } from "../../src/llm.ts";
import {
    ORCHESTRATOR,
    Orchestrator,
    OrchestratorSettings,
    OrchestratorLive,
} from "../../src/orchestrator/orchestrator.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { Toolbox } from "../../src/tools/mcp.ts";

type Script = ReadonlyArray<ReadonlyArray<Response.PartEncoded>>;

const trigger = (id: string, text: string): Trigger => ({
    id,
    source: "teams",
    threads: [`teams:${id}`],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text,
    channels: [],
    at: "2026-11-06T00:00:00Z",
});

const candidate = (id: string, text: string): Candidate => {
    const one = trigger(id, text);

    return {
        trigger: one,
        batch: [one],
        thread: {
            key: `teams:${id}`,
            triggerIds: [id],
            members: {},
            ended: [],
        },
        strength: "explicit",
        tickets: [],
        handedBack: [],
        policy: { mode: "observe", rules: [], sources: {}, tools: [] },
    };
};

const decide = (triggerId: string, decision: string): Response.PartEncoded => ({
    type: "tool-call",
    id: `call-${triggerId}-${decision}`,
    name: "orchestrator_decide",
    params: {
        // A bare trigger id means its first card.
        card_id: triggerId.includes("#") ? triggerId : `${triggerId}#1`,
        decision,
        title: `Work for ${triggerId}`,
        scope: "Do it",
        rules: [],
        acknowledgement: "On it.",
        reply: decision === "ignore" ? "Hi!" : "",
        ticket_id: "",
        reason: "asked",
    },
    providerExecuted: false,
});

const say = (text: string): Response.PartEncoded => ({ type: "text", text });

/** Build the orchestrator on a scripted model, with an optional Journal shared across builds. */
const harness = (
    script: Script,
    env: Record<string, string> = {},
    journal: Layer.Layer<Journal> = MemoryJournal,
    pause?: {
        entered: Deferred.Deferred<void>;
        resume: Deferred.Deferred<void>;
    }
) =>
    Effect.gen(function* () {
        const prompts = yield* Ref.make<ReadonlyArray<Prompt.Prompt>>([]);
        const turn = yield* Ref.make(0);

        const model = yield* LanguageModel.make({
            generateText: (options) =>
                Effect.gen(function* () {
                    yield* Ref.update(prompts, (all) => [
                        ...all,
                        options.prompt,
                    ]);

                    const index = yield* Ref.getAndUpdate(turn, (n) => n + 1);

                    if (pause !== undefined && index === 0) {
                        yield* Deferred.succeed(pause.entered, undefined);
                        yield* Deferred.await(pause.resume);
                    }

                    return [...(script[index] ?? [say("done")])];
                }),
            streamText: () => {
                throw new Error("not used");
            },
        });

        const deps = Layer.mergeAll(
            Layer.succeed(Llm, { worker: model, assessor: model }),
            Layer.succeed(Toolbox, { tools: [] }),
            MemoryStore,
            journal,
            Layer.mergeAll(
                outboxOf(() => Effect.void),
                sourceFacts()
            ),
            Layer.succeed(OrchestratorSettings, {
                prompt: prompt("orchestrator.md"),
                maxTurns: 20,
                maxMessages: 200,
                keepMessages: 40,
            })
        );

        const context = yield* Layer.build(
            OrchestratorLive.pipe(Layer.provideMerge(deps))
        );

        const orchestrator = yield* Orchestrator.pipe(
            Effect.provideContext(context)
        );

        const records = yield* Journal.pipe(Effect.provideContext(context));

        return { orchestrator, records, prompts };
    });

describe("review regressions: orchestrator", () => {
    it.effect(
        "an expired assessment cannot decide the replacement assessment",
        () =>
            Effect.gen(function* () {
                const entered = yield* Deferred.make<void>();
                const resume = yield* Deferred.make<void>();

                const { orchestrator } = yield* harness(
                    [
                        [decide("m1#1", "accept")],
                        [decide("m1#2", "ignore")],
                        [say("done")],
                    ],
                    {},
                    MemoryJournal,
                    { entered, resume }
                );

                const old = yield* orchestrator
                    .assess(candidate("m1", "old card"))
                    .pipe(Effect.forkChild);

                yield* Deferred.await(entered);
                yield* Fiber.interrupt(old);
                const original = candidate("m1", "old card");

                const extra: Trigger = {
                    ...trigger(
                        "extra",
                        "new evidence that changes the decision"
                    ),
                    threads: ["teams:m1"],
                    actor: { source: "teams", id: "bot", human: false },
                };

                // A requeued batch can retain its explicit primary while gaining an inferred event.
                const fresh = {
                    ...original,
                    batch: [...original.batch, extra],
                };

                const replacement = yield* orchestrator
                    .assess(fresh)
                    .pipe(Effect.forkChild);

                yield* Effect.yieldNow;
                yield* Deferred.succeed(resume, undefined);
                const result = yield* Fiber.join(replacement);
                expect(result._tag).toBe("Chat");
            })
    );
});

describe("review regressions: orchestrator recovery", () => {
    it.effect("a cut tool round gets results before the next model turn", () =>
        Effect.gen(function* () {
            const built = yield* Layer.build(MemoryJournal);
            const seeded = yield* Journal.pipe(Effect.provideContext(built));
            yield* seeded.append(
                ORCHESTRATOR,
                PromptModule.makeMessage("assistant", {
                    content: [
                        PromptModule.makePart("tool-call", {
                            id: "cut1",
                            name: "orchestrator_decide",
                            params: {},
                            providerExecuted: false,
                        }),
                    ],
                })
            );

            const { orchestrator, prompts } = yield* harness(
                [[decide("m1", "accept")], [say("ok")]],
                {},
                Layer.succeed(Journal, seeded)
            );

            yield* orchestrator.assess(candidate("m1", "the build is red"));
            const first = (yield* Ref.get(prompts))[0];

            const results =
                first?.content.flatMap((message) =>
                    message.role === "tool" ? message.content : []
                ) ?? [];

            expect(
                results.some(
                    (part) => part.type === "tool-result" && part.id === "cut1"
                )
            ).toBe(true);
            // A second start finds nothing to repair.
            const again = yield* seeded.transcript(ORCHESTRATOR);
            expect(
                again.filter((message) => message.role === "tool")
            ).toHaveLength(2);
        })
    );
});
