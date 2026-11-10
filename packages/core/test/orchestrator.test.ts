// Tests of the orchestrator with a scripted language model: decisions, reminders, notices, compaction, memory.
import { prompt } from "./support/prompts.ts";
import { outboxOf, sourceFacts } from "./support/ports.ts";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Layer, Ref } from "effect";
import { LanguageModel, type Prompt, type Response } from "effect/ai";
import { SUMMARY_HEADER } from "../src/agent/compaction.ts";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import { type Candidate } from "../src/core/ports.ts";
import { Llm } from "../src/llm.ts";
import {
    ORCHESTRATOR,
    Orchestrator,
    OrchestratorLive,
    OrchestratorSettings,
} from "../src/orchestrator/orchestrator.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { Toolbox } from "../src/tools/mcp.ts";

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
    limits: {
        readonly maxMessages?: number;
        readonly keepMessages?: number;
    } = {},
    journal: Layer.Layer<Journal> = MemoryJournal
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

                    return [...(script[index] ?? [say("done")])];
                }),
            streamText: () => {
                throw new Error("not used");
            },
        });

        const deps = Layer.mergeAll(
            Layer.succeed(Llm, { worker: model, assessor: model }),
            Layer.succeed(Toolbox, { tools: [] }),
            Layer.mergeAll(
                outboxOf(() => Effect.void),
                sourceFacts(['ops (test): Thread keys are "ops:<id>".'])
            ),
            MemoryStore,
            journal,
            Layer.succeed(OrchestratorSettings, {
                prompt: prompt("orchestrator.md"),
                maxTurns: 20,
                maxMessages: limits.maxMessages ?? 200,
                keepMessages: limits.keepMessages ?? 40,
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

describe("orchestrator", () => {
    it.effect(
        "decides a candidate card through orchestrator_decide, and keeps the card in its transcript",
        () =>
            Effect.gen(function* () {
                const { orchestrator, records } = yield* harness([
                    [decide("m1", "accept")],
                    [say("ok")],
                ]);

                const verdict = yield* orchestrator.assess(
                    candidate("m1", "the build is red")
                );

                expect(JSON.stringify(verdict)).toContain('"_tag":"Accept"');
                expect(
                    JSON.stringify(yield* records.transcript(ORCHESTRATOR))
                ).toContain("trigger_id: m1");
            })
    );

    it.effect(
        "decides two cards that arrive at the same time, whatever their order",
        () =>
            Effect.gen(function* () {
                // This model decides every card in its prompt that it has not decided yet,
                // so the test holds whether the second card joins the first run or a later one.
                const decided = new Set<string>();

                const model = yield* LanguageModel.make({
                    generateText: (options) =>
                        Effect.sync(() => {
                            const ids = Array.from(
                                JSON.stringify(options.prompt).matchAll(
                                    /trigger_id: (m\d)/g
                                ),
                                (match) => match[1] ?? ""
                            );

                            const fresh = Array.from(new Set(ids)).filter(
                                (id) => !decided.has(id)
                            );

                            for (const id of fresh) decided.add(id);

                            return fresh.length === 0
                                ? [say("ok")]
                                : fresh.map((id) =>
                                      decide(
                                          id,
                                          id === "m1" ? "accept" : "ignore"
                                      )
                                  );
                        }),
                    streamText: () => {
                        throw new Error("not used");
                    },
                });

                const deps = Layer.mergeAll(
                    Layer.succeed(Llm, { worker: model, assessor: model }),
                    Layer.succeed(OrchestratorSettings, {
                        prompt: prompt("orchestrator.md"),
                        maxTurns: 20,
                        maxMessages: 200,
                        keepMessages: 40,
                    }),
                    Layer.succeed(Toolbox, { tools: [] }),
                    Layer.mergeAll(
                        outboxOf(() => Effect.void),
                        sourceFacts(['ops (test): Thread keys are "ops:<id>".'])
                    ),
                    MemoryStore,
                    MemoryJournal
                );

                const context = yield* Layer.build(
                    OrchestratorLive.pipe(Layer.provideMerge(deps))
                );

                const orchestrator = yield* Orchestrator.pipe(
                    Effect.provideContext(context)
                );

                const both = yield* Effect.all(
                    [
                        orchestrator.assess(candidate("m1", "deploy failed")),
                        orchestrator.assess(candidate("m2", "thanks")),
                    ],
                    { concurrency: "unbounded" }
                );

                expect(
                    both.map((verdict) =>
                        JSON.stringify(verdict).includes('"_tag":"Accept"')
                    )
                ).toEqual([true, false]);
            })
    );

    it.effect(
        "reminds the orchestrator of a card it did not decide, then fails it after a second miss",
        () =>
            Effect.gen(function* () {
                const decided = yield* harness([
                    [say("hmm")],
                    [decide("m1", "accept")],
                    [say("ok")],
                ]);

                expect(
                    JSON.stringify(
                        yield* decided.orchestrator.assess(candidate("m1", "x"))
                    )
                ).toContain("Accept");
                expect(
                    JSON.stringify((yield* Ref.get(decided.prompts))[1])
                ).toContain("You did not decide these cards: m1");

                const missed = yield* harness([
                    [say("hmm")],
                    [say("still no")],
                ]);

                const result = yield* missed.orchestrator
                    .assess(candidate("m2", "y"))
                    .pipe(Effect.result);

                expect(JSON.stringify(result)).toContain("did not decide");
            })
    );

    it.effect(
        "keeps a notice in its memory without a run, and reads it in the next run",
        () =>
            Effect.gen(function* () {
                const { orchestrator, prompts } = yield* harness([
                    [decide("m1", "accept")],
                    [say("ok")],
                ]);

                yield* orchestrator.notice(
                    "Ticket k-0 reported ready: p99 back to normal."
                );

                expect(yield* Ref.get(prompts)).toEqual([]);

                yield* orchestrator.assess(candidate("m1", "is p99 ok now?"));

                expect(JSON.stringify((yield* Ref.get(prompts))[0])).toContain(
                    "[notice] Ticket k-0 reported ready"
                );
            })
    );

    it.effect(
        "compacts a long history into a summary, and stores it as a checkpoint",
        () =>
            Effect.gen(function* () {
                const { orchestrator, records, prompts } = yield* harness(
                    [
                        [decide("m1", "accept")],
                        [say("ok")],
                        // The summary request of the compaction before the second card.
                        [
                            say(
                                "Alice asked about the red build; Ticket for m1 is open."
                            ),
                        ],
                        [decide("m2", "accept")],
                        [say("ok")],
                    ],
                    { maxMessages: 3, keepMessages: 1 }
                );

                yield* orchestrator.notice("first");
                yield* orchestrator.assess(candidate("m1", "the build is red"));
                yield* orchestrator.notice("second");
                yield* orchestrator.assess(candidate("m2", "and now staging"));

                const transcript = JSON.stringify(
                    yield* records.transcript(ORCHESTRATOR)
                );

                expect(transcript).toContain(SUMMARY_HEADER.slice(1, 20));
                expect(transcript).toContain("Ticket for m1 is open");
                expect(transcript).not.toContain("the build is red");
                expect(JSON.stringify((yield* Ref.get(prompts))[3])).toContain(
                    "Ticket for m1 is open"
                );
            })
    );

    it.effect(
        "remembers earlier cards after a restart, through the Journal",
        () =>
            Effect.gen(function* () {
                // One Journal for both builds, as SQLite is across a restart.
                const shared = yield* Layer.build(MemoryJournal);

                const journal = Layer.succeed(
                    Journal,
                    yield* Journal.pipe(Effect.provideContext(shared))
                );

                const first = yield* harness(
                    [[decide("m1", "accept")], [say("ok")]],
                    {},
                    journal
                );

                yield* first.orchestrator.assess(
                    candidate("m1", "checkout is slow")
                );

                const second = yield* harness(
                    [[decide("m2", "ignore")], [say("ok")]],
                    {},
                    journal
                );

                const fiber = yield* second.orchestrator
                    .assess(candidate("m2", "same as before?"))
                    .pipe(Effect.forkChild);

                yield* Fiber.join(fiber);

                expect(
                    JSON.stringify((yield* Ref.get(second.prompts))[0])
                ).toContain("checkout is slow");
            })
    );

    it.effect(
        "holds a notice that arrives during a run, and adds it after the run without a turn",
        () =>
            Effect.gen(function* () {
                const gate = yield* Deferred.make<void>();
                const calls = yield* Ref.make(0);

                const model = yield* LanguageModel.make({
                    generateText: () =>
                        Effect.gen(function* () {
                            const index = yield* Ref.getAndUpdate(
                                calls,
                                (n) => n + 1
                            );

                            // The first turn waits, so the notice arrives while the run is active.
                            if (index === 0) {
                                yield* Deferred.await(gate);

                                return [decide("m1", "accept")];
                            }

                            return [say("ok")];
                        }),
                    streamText: () => {
                        throw new Error("not used");
                    },
                });

                const deps = Layer.mergeAll(
                    Layer.succeed(Llm, { worker: model, assessor: model }),
                    Layer.succeed(OrchestratorSettings, {
                        prompt: prompt("orchestrator.md"),
                        maxTurns: 20,
                        maxMessages: 200,
                        keepMessages: 40,
                    }),
                    Layer.succeed(Toolbox, { tools: [] }),
                    Layer.mergeAll(
                        outboxOf(() => Effect.void),
                        sourceFacts(['ops (test): Thread keys are "ops:<id>".'])
                    ),
                    MemoryStore,
                    MemoryJournal
                );

                const context = yield* Layer.build(
                    OrchestratorLive.pipe(Layer.provideMerge(deps))
                );

                const orchestrator = yield* Orchestrator.pipe(
                    Effect.provideContext(context)
                );

                const records = yield* Journal.pipe(
                    Effect.provideContext(context)
                );

                const verdict = yield* orchestrator
                    .assess(candidate("m1", "x"))
                    .pipe(Effect.forkChild);

                yield* Effect.yieldNow;
                yield* orchestrator.notice("Ticket k-9 reported ready.");
                yield* Deferred.succeed(gate, undefined);
                yield* Fiber.join(verdict);
                yield* Effect.yieldNow;

                // Two turns for the card; none for the notice.
                expect(yield* Ref.get(calls)).toBe(2);
                expect(
                    JSON.stringify(yield* records.transcript(ORCHESTRATOR))
                ).toContain("[notice] Ticket k-9");
            })
    );
});
