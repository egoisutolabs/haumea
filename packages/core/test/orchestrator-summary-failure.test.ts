// The orchestrator with a memory that is long enough to be summarized, on a model that cannot write the summary: a
// card still gets its decision, or its failure, and never waits for a run that ended.
import { prompt } from "./support/prompts.ts";
import { outboxOf, sourceFacts } from "./support/ports.ts";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Ref } from "effect";
import { AiError, LanguageModel, type Response } from "effect/ai";
import { MemoryJournal } from "../src/agent/journal.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import { type Candidate } from "../src/core/ports.ts";
import { Llm } from "../src/llm.ts";
import {
    Orchestrator,
    OrchestratorLive,
    OrchestratorSettings,
} from "../src/orchestrator/orchestrator.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { Toolbox } from "../src/tools/mcp.ts";

const candidate = (id: string, text: string): Candidate => {
    const trigger: Trigger = {
        id,
        source: "teams",
        threads: [`teams:${id}`],
        actor: { source: "teams", id: "alice", human: true, name: "Alice" },
        addressed: "mention",
        scope: { row: "ops", observed: false },
        text,
        channels: [],
        at: "2026-11-06T00:00:00Z",
    };

    return {
        trigger,
        batch: [trigger],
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

const decide = (cardId: string): Response.PartEncoded => ({
    type: "tool-call",
    id: `call-${cardId}`,
    name: "orchestrator_decide",
    params: {
        card_id: cardId,
        decision: "accept",
        title: "Work",
        scope: "Do it",
        rules: [],
        acknowledgement: "On it.",
        reply: "",
        ticket_id: "",
        reason: "asked",
    },
    providerExecuted: false,
});

// A failure that the model request does not try again, so no test waits for a retry.
const refused = new AiError.AiError({
    module: "test",
    method: "generateText",
    reason: new AiError.AuthenticationError({ kind: "InvalidKey" }),
});

/**
 * The orchestrator on a model that decides each card it is shown, and fails each request `fails` names. The memory
 * is summarized as soon as it has more than three messages.
 */
const harness = (fails: (request: string) => boolean) =>
    Effect.gen(function* () {
        const summaries = yield* Ref.make(0);

        const model = yield* LanguageModel.make({
            generateText: (options) =>
                Effect.gen(function* () {
                    const request = JSON.stringify(options.prompt);

                    if (request.includes("You write a summary"))
                        yield* Ref.update(summaries, (count) => count + 1);

                    if (fails(request)) return yield* Effect.fail(refused);

                    // The newest card of the request that has no decision yet.
                    const cards = [
                        ...request.matchAll(/card_id: ([^\\\s]+)/g),
                    ].flatMap((match) =>
                        match[1] === undefined ||
                        request.includes(`call-${match[1]}`)
                            ? []
                            : [match[1]]
                    );

                    const next = cards.at(-1);

                    return next === undefined
                        ? [{ type: "text" as const, text: "ok" }]
                        : [decide(next)];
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
            MemoryJournal,
            Layer.succeed(OrchestratorSettings, {
                prompt: prompt("orchestrator.md"),
                maxTurns: 20,
                maxMessages: 3,
                keepMessages: 1,
            })
        );

        const context = yield* Layer.build(
            OrchestratorLive.pipe(Layer.provideMerge(deps))
        );

        const orchestrator = yield* Orchestrator.pipe(
            Effect.provideContext(context)
        );

        return { orchestrator, summaries };
    });

const isSummary = (request: string) => request.includes("You write a summary");

describe("orchestrator whose memory cannot be summarized", () => {
    it.effect(
        "decides a card when the model fails the summary of its long memory",
        () =>
            Effect.gen(function* () {
                const { orchestrator, summaries } = yield* harness(isSummary);

                yield* orchestrator.assess(candidate("m1", "the build is red"));
                yield* orchestrator.notice("Ticket k-m1 ended: completed.");

                // The memory is long now: the second card finds a summary that fails.
                const verdict = yield* orchestrator
                    .assess(candidate("m2", "and now staging"))
                    .pipe(Effect.result);

                expect(yield* Ref.get(summaries)).toBeGreaterThan(0);
                expect(JSON.stringify(verdict)).toContain('"_tag":"Accept"');
            }),
        5000
    );

    it.effect(
        "fails each later card at once when the model fails every request, and does not leave one waiting",
        () =>
            Effect.gen(function* () {
                const down = yield* Ref.make(false);

                const { orchestrator } = yield* harness(() =>
                    Effect.runSync(Ref.get(down))
                );

                yield* orchestrator.assess(candidate("m1", "the build is red"));
                yield* orchestrator.notice("Ticket k-m1 ended: completed.");
                yield* Ref.set(down, true);

                for (const id of ["m2", "m3"]) {
                    const result = yield* orchestrator
                        .assess(candidate(id, "anyone there?"))
                        .pipe(Effect.result);

                    expect(JSON.stringify(result)).toContain("refused the key");
                }
            }),
        5000
    );
});
