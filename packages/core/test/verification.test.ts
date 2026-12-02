// Tests of the verdict translation (a reply is not authorization: see judge.test.ts) and of verification before `ready`.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Prompt } from "effect/ai";
import { toAssessment } from "../src/assessor/assessment.ts";
import { Assessment } from "../src/core/ports.ts";
import { QUOTE_CHARS, references } from "../src/core/models/report.ts";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import {
    recordedCalls,
    described,
    evidenceProblem,
} from "../src/executor/evidence.ts";

describe("verdict translation", () => {
    it("reads a chat, or an ignore with a reply, as a chat, and one without a reply as silence", () => {
        expect(
            toAssessment({ decision: "chat", reply: "Hi!", reason: "greeting" })
        ).toEqual(Assessment.Chat({ reason: "greeting", reply: "Hi!" }));
        expect(
            toAssessment({ decision: "ignore", reply: "Hi!", reason: "" })._tag
        ).toBe("Chat");
        expect(
            toAssessment({ decision: "chat", reply: " ", reason: "" })._tag
        ).toBe("Ignore");
        expect(toAssessment({ decision: "ignore", reason: "" })._tag).toBe(
            "Ignore"
        );
    });

    it("keeps the person's words; the judgement decides whether they count", () => {
        expect(
            toAssessment({
                decision: "accept",
                title: "Restart",
                scope: "Restart the api job",
                evidence: "can you also restart the api job?",
                reason: "asked",
            })
        ).toMatchObject({ evidence: "can you also restart the api job?" });
    });
});

const result = (id: string, name: string, isFailure: boolean) =>
    Prompt.makeMessage("tool", {
        content: [
            Prompt.makePart("tool-result", {
                id,
                name,
                isFailure,
                result: `[call ${id}]\nstatus ok\n  errors: 0   p99 120 ms`,
                providerExecuted: false,
            }),
        ],
    });

const host = new Set(["haumea_thread"]);

describe("verification before ready", () => {
    const history = [result("c1", "datadog_search_logs", false)];

    const entry = { callId: "c1", claim: "p99 is fine" };

    const check = (quote: string | undefined, text = "") =>
        evidenceProblem(
            history,
            [quote === undefined ? entry : { ...entry, quote }],
            host,
            new Map(),
            false,
            text
        );

    it("takes a quote that the call's result holds, also across its lines", () => {
        expect(check("p99 120 ms")).toBeUndefined();
        expect(check("status ok errors: 0")).toBeUndefined();
    });

    it("refuses evidence without a quote, with words the result does not hold, or with a quote that is too long", () => {
        expect(check(undefined)).toContain("give `quote`");
        expect(check("p99 80 ms")).toContain(
            "c1 (datadog_search_logs): the quote is not in the result"
        );
        expect(check("x".repeat(QUOTE_CHARS + 1))).toContain("is over");
    });

    it("checks a quote against the Journal's record of a call that is not in the history", () => {
        const recorded = new Map([
            [
                "w1",
                {
                    name: "jenkins_build_status",
                    failed: false,
                    text: "build 41 SUCCESS",
                    args: '{"build":41}',
                },
            ],
        ]);

        const poll = { callId: "w1", claim: "green", quote: "41 SUCCESS" };

        expect(evidenceProblem([], [poll], host, recorded)).toBeUndefined();
        expect(
            evidenceProblem(
                [],
                [{ ...poll, quote: "42 SUCCESS" }],
                host,
                recorded
            )
        ).toContain("not in the result");
        expect(described([], [poll], host, recorded)).toEqual([
            { ...poll, tool: "jenkins_build_status", args: '{"build":41}' },
        ]);
    });

    it("refuses a text that cites a number the evidence does not have, and takes an index for no citation", () => {
        expect(check("p99 120 ms", "p99 is fine [1].")).toBeUndefined();
        expect(check("p99 120 ms", "hosts[0] is fine [1].")).toBeUndefined();
        expect(
            check("p99 120 ms", "p99 is fine [1], no errors [2].")
        ).toContain("The text cites [2], but the evidence has 1 entry");
    });

    it("writes the evidence as numbered references", () => {
        expect(
            references([
                {
                    callId: "c1",
                    claim: "the monitor alerts",
                    // White space becomes one space, and a backtick cannot end the code.
                    quote: "state Alert\n  value `18.2%`",
                    tool: "datadog_get_monitor",
                    args: '{"id":"4411"}',
                },
                { callId: "c2", claim: "an old entry without a quote" },
            ])
        ).toBe(
            '**Evidence**\n\n[1] `datadog_get_monitor {"id":"4411"}`: `state Alert value \'18.2%\'`\n\n[2] an old entry without a quote'
        );
        expect(references([])).toBeUndefined();
    });

    it("says when each fact was read, so a reader sees how old it is", () => {
        expect(
            references([
                {
                    callId: "c1",
                    claim: "the monitor alerts",
                    quote: "state Alert",
                    tool: "datadog_get_monitor",
                    args: "{}",
                    at: "2026-11-09T14:04:31.120Z",
                },
            ])
        ).toBe(
            "**Evidence**\n\n[1] `datadog_get_monitor` (read 2026-11-09 14:04 UTC): `state Alert`"
        );
    });

    it("lets an answer that used no system rest on no call", () => {
        expect(
            evidenceProblem([result("h1", "haumea_thread", false)], [], host)
        ).toBeUndefined();
    });

    it("refuses a ready without evidence when the Journal holds a call that a compaction took out of the history", () => {
        expect(evidenceProblem([], [], host, new Map(), true)).toContain(
            "A ready Report needs evidence"
        );
        expect(evidenceProblem([], [], host, new Map(), false)).toBeUndefined();
    });

    it("refuses a ready without evidence once a system was used", () => {
        expect(
            evidenceProblem(
                [result("c1", "datadog_search_logs", false)],
                [],
                host
            )
        ).toContain("needs evidence");
    });

    it("accepts calls that succeeded, and names each one that did not or is not there", () => {
        const history = [
            result("c1", "datadog_search_logs", false),
            result("c2", "jenkins_build_job", true),
        ];

        expect(
            evidenceProblem(
                history,
                [{ callId: "c1", claim: "no errors", quote: "errors: 0" }],
                host
            )
        ).toBeUndefined();

        const problem = evidenceProblem(
            history,
            [
                { callId: "c2", claim: "build is green" },
                { callId: "c7", claim: "made up" },
            ],
            host
        );

        expect(problem).toContain("c2 (jenkins_build_job): the call failed");
        expect(problem).toContain("c7: no result of this id");
    });

    it("does not take a host tool as evidence", () => {
        expect(
            evidenceProblem(
                [
                    result("c1", "datadog_search_logs", false),
                    result("h1", "haumea_thread", false),
                ],
                [{ callId: "h1", claim: "a person said it is fine" }],
                host
            )
        ).toContain(
            "h1 (haumea_thread): a host tool is not evidence. Leave it out"
        );
    });

    it("takes a recorded call with an unknown outcome as failed, whatever its record says of an error", async () => {
        const recorded = await Effect.runPromise(
            Effect.gen(function* () {
                const journal = yield* Journal;

                yield* journal.begin({
                    id: "c7",
                    ticketId: "k-1",
                    tool: "deploy_start",
                    args: {},
                    replay: "unsafe",
                    at: 0,
                });
                yield* journal.finish("c7", {
                    text: "deployment accepted",
                    isError: false,
                    terminate: false,
                    unknownOutcome: true,
                });

                return yield* recordedCalls(journal, "k-1", [{ callId: "c7" }]);
            }).pipe(Effect.provide(MemoryJournal))
        );

        expect(recorded.get("c7")?.failed).toBe(true);
    });
});
