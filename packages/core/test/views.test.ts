// Tests of the pages that agents read of the domain state: one Thread with its messages and Decisions, and the
// Tickets, open ones first. An agent decides from these lines, so they must say what happened and why.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { describeThread, describeTickets } from "../src/agent/views.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [],
};

const message = (id: string, thread: string, text: string): Trigger => ({
    id,
    source: "teams",
    threads: [`teams:${thread}`],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text,
    channels: [{ source: "teams", address: thread }],
    at: "2026-11-08T00:00:00Z",
});

const accept = Assessment.Accept({
    title: "Checkout latency",
    scope: "Find why checkout is slow",
    rules: [],
    acknowledgement: "",
    reason: "a person asked",
});

describe("the pages agents read", () => {
    it.effect(
        "a Thread page shows who said what, and each Decision of the host with its reason",
        () =>
            Effect.gen(function* () {
                const { engine, store } = yield* engineHarness(policy, accept);

                expect(yield* describeThread(store, "teams:c1")).toBe(
                    "Thread teams:c1: no record."
                );

                yield* engine.receive(
                    message("m1", "c1", "why is checkout slow?")
                );

                const page = yield* describeThread(store, "teams:c1");

                expect(page).toContain("Thread teams:c1");
                expect(page).toContain(
                    "- 2026-11-08T00:00:00Z [m1] Alice: why is checkout slow?"
                );
                expect(page).toContain("accept (message m1): a person asked");
            })
    );

    it.effect(
        "the Tickets page lists open Tickets first, with what each waits for, its last words and any unknown call",
        () =>
            Effect.gen(function* () {
                const { engine, store } = yield* engineHarness(policy, accept);

                expect(yield* describeTickets(store)).toBe("No Tickets yet.");

                yield* engine.receive(
                    message("m1", "c1", "why is checkout slow?")
                );
                yield* engine.receive(message("m2", "c2", "is billing ok?"));
                yield* engine.report("k-m1", {
                    state: "ready",
                    text: "The 14:02 deploy raised p95.",
                });
                yield* engine.recordUncertain("k-m2", [
                    { callId: "c9", tool: "jira_create_issue" },
                ]);

                const lines = (yield* describeTickets(store)).split("\n");

                expect(lines).toHaveLength(2);
                // The open Ticket comes first, though it is the newer one.
                expect(lines[0]).toContain("- k-m2 (open, waits for");
                expect(lines[0]).toContain('"Checkout latency" on teams:c2');
                expect(lines[0]).toContain(
                    "unknown outcome, check: jira_create_issue c9"
                );
                expect(lines[1]).toContain("- k-m1 (ended completed)");
                expect(lines[1]).toContain(
                    "last report: The 14:02 deploy raised p95."
                );

                // A person looked in Jira and says so: the call stops asking for attention, one time.
                expect(yield* engine.checkUncertain("k-m2", "c9")).toBe(true);
                expect(yield* engine.checkUncertain("k-m2", "c9")).toBe(false);
                expect(yield* engine.checkUncertain("k-m2", "nope")).toBe(
                    false
                );
                expect(yield* describeTickets(store)).not.toContain(
                    "unknown outcome"
                );
                // The record itself stays on the Ticket.
                expect((yield* store.ticket("k-m2"))?.uncertain).toMatchObject([
                    { callId: "c9", tool: "jira_create_issue" },
                ]);
                expect(
                    (yield* store.ticket("k-m2"))?.uncertain?.[0]?.checkedAt
                ).toBeDefined();
            })
    );
});
