// Tests of the model assessor with a scripted language model.
import { prompt } from "./support/prompts.ts";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Ref } from "effect";
import { LanguageModel, type Response } from "effect/ai";
import { ModelAssessor, ModelAssessorSettings } from "../src/assessor/model.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import { Assessor, type Candidate } from "../src/core/ports.ts";
import { Llm } from "../src/llm.ts";
import { Toolbox } from "../src/tools/mcp.ts";
import { decodeAssessment } from "../src/assessor/assessment.ts";

const trigger: Trigger = {
    id: "teams:1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: "why is checkout slow?",
    channels: [],
    at: "2026-11-05T00:00:00Z",
};

const candidate: Candidate = {
    trigger,
    batch: [trigger],
    thread: {
        key: "teams:c1",
        triggerIds: [trigger.id],
        members: {},
        ended: [],
    },
    strength: "explicit",
    tickets: [],
    handedBack: [],
    policy: { mode: "observe", rules: [], sources: {}, tools: [] },
};

const assessment = (decision: string): Response.PartEncoded => ({
    type: "tool-call",
    id: "a1",
    name: "assessment",
    params: {
        decision,
        title: "Checkout latency",
        scope: "Answer the question",
        rules: [],
        acknowledgement: "Looking at checkout latency.",
        ticket_id: "",
        reply: decision === "ignore" ? "Hi! Ask me about the service." : "",
        reason: "asked",
    },
    providerExecuted: false,
});

const assess = (reply: ReadonlyArray<Response.PartEncoded>) =>
    Effect.gen(function* () {
        const choices = yield* Ref.make<ReadonlyArray<string>>([]);
        const prompts = yield* Ref.make<ReadonlyArray<string>>([]);

        const model = yield* LanguageModel.make({
            generateText: (options) =>
                Ref.update(choices, (all) => [
                    ...all,
                    JSON.stringify(options.toolChoice),
                ]).pipe(
                    Effect.andThen(
                        Ref.update(prompts, (all) => [
                            ...all,
                            JSON.stringify(options.prompt),
                        ])
                    ),
                    Effect.as([...reply])
                ),
            streamText: () => {
                throw new Error("not used");
            },
        });

        const context = yield* Layer.build(
            ModelAssessor.pipe(
                Layer.provide(
                    Layer.mergeAll(
                        Layer.succeed(Llm, { worker: model, assessor: model }),
                        Layer.succeed(ModelAssessorSettings, {
                            prompt: prompt("assessor.md"),
                            retries: 1,
                        })
                    )
                ),
                Layer.provide(Layer.succeed(Toolbox, { tools: [] }))
            )
        );

        const assessor = yield* Assessor.pipe(Effect.provideContext(context));
        const result = yield* assessor.assess(candidate).pipe(Effect.result);

        return {
            result,
            choices: yield* Ref.get(choices),
            prompts: yield* Ref.get(prompts),
        };
    });

describe("model assessor", () => {
    it.effect(
        "decodes the assessment call into an Accept, and never forces the tool",
        () =>
            Effect.gen(function* () {
                const { result, choices } = yield* assess([
                    assessment("accept"),
                ]);

                expect(JSON.stringify(result)).toContain("Checkout latency");
                expect(JSON.stringify(result)).toContain('"_tag":"Accept"');
                expect(choices).toEqual(['"auto"']);
            })
    );

    it.effect("fails when the model answers without the assessment call", () =>
        Effect.gen(function* () {
            const { result } = yield* assess([{ type: "text", text: "Sure!" }]);

            expect(JSON.stringify(result)).toContain("AssessorError");
        })
    );

    it.effect("fails when the call has invalid arguments", () =>
        Effect.gen(function* () {
            const { result } = yield* assess([assessment("maybe")]);

            expect(JSON.stringify(result)).toContain("AssessorError");
        })
    );

    it.effect("keeps the reply of an ignored explicit message", () =>
        Effect.gen(function* () {
            const { result } = yield* assess([assessment("ignore")]);

            expect(JSON.stringify(result)).toContain(
                "Hi! Ask me about the service."
            );
        })
    );

    it.effect("accepts rules as a JSON string, and missing empty fields", () =>
        Effect.gen(function* () {
            const loose: Response.PartEncoded = {
                type: "tool-call",
                id: "a1",
                name: "assessment",
                params: {
                    decision: "accept",
                    title: "Errors",
                    scope: "Triage",
                    rules: '["alert-triage"]',
                    reason: "The alert matches the rule.",
                },
                providerExecuted: false,
            };

            const { result } = yield* assess([loose]);

            expect(JSON.stringify(result)).toContain(
                '"rules":["alert-triage"]'
            );
        })
    );

    it.effect(
        "does not take an accept that names no work: no title, no scope or no reason",
        () =>
            Effect.gen(function* () {
                const whole = {
                    decision: "accept",
                    title: "Errors",
                    scope: "Triage",
                    reason: "asked",
                };

                expect(
                    (yield* Effect.result(decodeAssessment(whole)))._tag
                ).toBe("Success");

                for (const blank of ["title", "scope", "reason"])
                    expect(
                        (yield* Effect.result(
                            decodeAssessment({ ...whole, [blank]: " " })
                        ))._tag
                    ).toBe("Failure");

                // Any other decision needs none of the three.
                expect(
                    (yield* Effect.result(
                        decodeAssessment({ decision: "ignore" })
                    ))._tag
                ).toBe("Success");
            })
    );

    it.effect("tells the model which systems are connected", () =>
        Effect.gen(function* () {
            const { prompts } = yield* assess([assessment("accept")]);

            expect(prompts[0]).toContain("Connected systems: none.");
        })
    );
});
