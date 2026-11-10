// Tests of a run that fails at the model: a failure that can pass lets the same Assignment go on by itself, and a
// person never reads the provider's own text.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue, Ref } from "effect";
import { AiError } from "effect/ai";
import { TestClock } from "effect/testing";
import { MODEL_RETRIES } from "../src/agent/loop.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { failureText, TRANSIENT_TRIES } from "../src/executor/agent.ts";
import { agentHarness, type ScriptedTurn } from "./support/agent.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [],
};

const ticket: Ticket = {
    id: "k-1",
    title: "Checkout 500s",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "teams", id: "alice", human: true },
        basis: { via: "addressed", source: "teams", row: "ops" },
        rules: [],
        scope: "Find the cause",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
};

const input = { id: "t1", text: "why 500?", from: "alice", human: true };

const failure = (reason: AiError.AiError["reason"]) =>
    new AiError.AiError({ module: "test", method: "generateText", reason });

const rateLimited = failure(new AiError.RateLimitError({}));

const overBudget = failure(
    new AiError.InvalidRequestError({
        description: "Budget has been exceeded! Current cost: 10, Max: 10",
    })
);

// An older LiteLLM answers a used-up budget with 429: a rate limit whose message drops the gateway's text.
const overBudgetAs429 = failure(
    new AiError.RateLimitError({
        metadata: { "openai-compat": { errorType: "budget_exceeded" } },
    })
);

/** One attempt of a run: the request, and each of its retries inside the loop. */
const REQUESTS_PER_ATTEMPT = 1 + MODEL_RETRIES;

const failures = (attempts: number): ReadonlyArray<ScriptedTurn> =>
    Array.from({ length: attempts * REQUESTS_PER_ATTEMPT }, () => rateLimited);

/** Start the Ticket, let the waits pass, and answer its first Report with the prompts the model got. */
const firstReport = (script: ReadonlyArray<ScriptedTurn>) =>
    Effect.gen(function* () {
        const { executor, reports, prompts } = yield* agentHarness(script, {
            policy,
            tools: [],
        });

        yield* executor.start(ticket, [input]);

        const report = yield* Effect.forkChild(Queue.take(reports));

        yield* TestClock.adjust("10 minutes");

        return {
            report: (yield* Fiber.join(report)).report,
            prompts: yield* Ref.get(prompts),
        };
    });

describe("a run that fails at the model", () => {
    it.effect(
        "goes on by itself after a failure that passed, with a note to the agent",
        () =>
            Effect.gen(function* () {
                const { report, prompts } = yield* firstReport([
                    ...failures(1),
                    [{ type: "text", text: "It was the cache." }],
                ]);

                expect(report).toEqual({
                    state: "waiting",
                    text: "It was the cache.",
                });
                expect(JSON.stringify(prompts.at(-1))).toContain(
                    "Your last turn failed for a passing reason"
                );
                // The person's message is in the history one time: the note did not send it again.
                expect(
                    JSON.stringify(prompts.at(-1)).split("why 500?").length - 1
                ).toBe(1);
            })
    );

    it.effect(
        "reports failed when the failure does not pass, in the host's words",
        () =>
            Effect.gen(function* () {
                const { report, prompts } = yield* firstReport(failures(10));

                expect(report).toEqual({
                    state: "failed",
                    text: failureText(rateLimited),
                });
                expect(report.text).not.toContain("RateLimit");
                expect(prompts.length).toBe(
                    (1 + TRANSIENT_TRIES) * REQUESTS_PER_ATTEMPT
                );
            })
    );

    it.effect(
        "does not go on when the model budget is used up, and says what a person must do",
        () =>
            Effect.gen(function* () {
                const { report, prompts } = yield* firstReport([
                    overBudget,
                    [{ type: "text", text: "never" }],
                ]);

                expect(report.state).toBe("failed");
                expect(report.text).toContain("The model budget is used up");
                expect(report.text).not.toContain("Current cost");
                expect(prompts.length).toBe(1);
            })
    );

    it.effect(
        "knows a used-up budget that arrives as a rate limit, and does not wait for it to pass",
        () =>
            Effect.gen(function* () {
                const { report, prompts } = yield* firstReport(
                    Array.from({ length: 20 }, () => overBudgetAs429)
                );

                expect(report.state).toBe("failed");
                expect(report.text).toContain("The model budget is used up");
                // The loop tries a rate limit again; the run does not go on after that.
                expect(prompts.length).toBe(REQUESTS_PER_ATTEMPT);
            })
    );
});
