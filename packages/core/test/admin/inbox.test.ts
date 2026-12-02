// Tests of the operator's inbox of the Overview: a piece of work that needs a person counts one time with its
// Approval, the recent outcomes hold one row for each piece of work, a refusal names the section of the Policy page
// that decides it, and the history shows a sender's own words without the host's header.
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { endedLimit } from "../../src/admin/tickets.ts";
import {
    approvalView,
    decisionsNeeded,
    messageOutcome,
    recentOutcomes,
    workOutcome,
} from "../../src/admin/inbox.ts";
import { policySection } from "../../src/admin/policy-section.ts";
import { inputParts, type TicketRow } from "../../src/admin/views.ts";
import type { ApprovalRequest } from "../../src/core/approvals.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import {
    OVERRIDE_CODES,
    REFUSAL_CODES,
} from "../../src/core/policy/reasons.ts";
import { Assessment } from "../../src/core/ports.ts";
import { engineHarness } from "../support/harness.ts";

const row = (id: string, change: Partial<TicketRow> = {}): TicketRow => ({
    id,
    title: `Work ${id}`,
    open: true,
    waiting: { on: "worker", action: "work" },
    strength: "explicit",
    actor: "Ada",
    source: "console",
    request: undefined,
    requests: 1,
    lastRequest: undefined,
    reason: undefined,
    threads: [`console:${id}`],
    started: "2026-12-01T10:00:00.000Z",
    ended: undefined,
    assignments: 1,
    assignment: "running",
    latest: undefined,
    uncertain: 0,
    repairs: 0,
    watches: 0,
    activity: undefined,
    can: { retry: false, status: false },
    ...change,
});

const asked = (ticketId: string): ApprovalRequest => ({
    id: `a-${ticketId}`,
    ticketId,
    tool: "builds_env",
    summary: "name=HOME",
    channels: [
        { source: "console", address: "conv-1" },
        { source: "teams", address: "19:room" },
    ],
});

const waits = (id: string) =>
    row(id, {
        waiting: { on: "person", action: "approve builds_env (name=HOME)" },
    });

describe("the work that needs a person's decision", () => {
    it("counts a Ticket that waits for an Approval one time, with the Approval and where the dashboard answers it", () => {
        const needed = decisionsNeeded(
            [waits("k-1"), row("k-2")],
            [asked("k-1")],
            "console"
        );

        expect(needed).toHaveLength(1);
        expect(needed[0]).toMatchObject({
            row: { id: "k-1" },
            approval: {
                id: "a-k-1",
                tool: "builds_env",
                summary: "name=HOME",
                conversation: "conv-1",
                elsewhere: ["teams"],
            },
        });
    });

    it("lists a Ticket with an unchecked call one time, also when it waits for a person and is listed twice", () => {
        const cut = row("k-3", {
            uncertain: 2,
            waiting: { on: "person", action: "answer: is it fixed?" },
        });

        const needed = decisionsNeeded([cut, waits("k-4"), cut], [], "console");

        expect(needed.map((entry) => entry.row.id)).toEqual(["k-3", "k-4"]);
        expect(needed[0]?.approval).toBeUndefined();
    });

    it("names no conversation for an Approval that was posted only in a team chat, or when Ask is off", () => {
        const teams = {
            ...asked("k-1"),
            channels: [asked("k-1").channels[1]!],
        };

        expect(approvalView(teams, "console")).toEqual({
            id: "a-k-1",
            ticketId: "k-1",
            tool: "builds_env",
            summary: "name=HOME",
            elsewhere: ["teams"],
        });
        expect(approvalView(asked("k-1"), undefined).conversation).toBe(
            undefined
        );
    });
});

describe("the recent outcomes", () => {
    it("shows a piece of work as one row with its latest state: who acts, then its Report, then its end", () => {
        expect(workOutcome(row("k-1"))).toMatchObject({
            id: "k-1",
            kind: "work",
            family: "waits",
            state: "worker",
            text: "",
            source: "console",
        });

        const reported = row("k-1", {
            latest: {
                state: "ready",
                at: "2026-12-01T10:02:00.000Z",
                text: "builds_echo answered [1]: hi",
            },
        });

        expect(workOutcome(reported)).toMatchObject({
            family: "report",
            state: "ready",
            text: "builds_echo answered [1]: hi",
            at: Date.parse("2026-12-01T10:02:00.000Z"),
        });

        expect(
            workOutcome({
                ...reported,
                open: false,
                ended: {
                    by: "executor",
                    outcome: "completed",
                    at: "2026-12-01T10:03:00.000Z",
                },
            })
        ).toMatchObject({
            family: "ended",
            state: "completed",
            text: "builds_echo answered [1]: hi",
            at: Date.parse("2026-12-01T10:03:00.000Z"),
        });
    });

    it("names the section of the Policy page for every refusal that a section decides", () => {
        expect(
            Object.fromEntries(
                [...REFUSAL_CODES, ...OVERRIDE_CODES].map((code) => [
                    code,
                    policySection(code),
                ])
            )
        ).toEqual({
            bot_not_listed: "people",
            not_allowed: "people",
            not_addressed: "people",
            admission_ignored: "people",
            no_rule_matches: "work",
            mode_off: "work",
            mode_observe: "work",
            no_enabled_rule: "work",
            stop_refused: undefined,
            stop_not_explicit: undefined,
        });
        expect(policySection("toString")).toBe(undefined);
    });

    const event: Trigger = {
        id: "ci:1",
        source: "ci",
        threads: ["ci:build-main"],
        actor: { source: "ci", id: "jenkins", human: false, name: "Jenkins" },
        scope: { row: "events", observed: true },
        text: "Payments build failed",
        channels: [],
        at: "2026-12-01T10:00:00.000Z",
    };

    it("says why an ignored event started no work in the Policy's sentence, apart from what the model said", () => {
        const outcome = messageOutcome(
            {
                id: "d-ci:1",
                triggerId: "ci:1",
                threadKey: "ci:build-main",
                kind: "ignore",
                reason: "no_enabled_rule",
                policyVersion: "p1",
                assessed: {
                    outcome: "accept",
                    reason: "The offline model accepts every message.",
                },
                at: "2026-12-01T10:00:01.000Z",
            },
            event
        );

        expect(outcome).toMatchObject({
            kind: "message",
            family: "decision",
            state: "ignore",
            title: "Payments build failed",
            actor: "Jenkins",
            source: "ci",
            code: "no_enabled_rule",
            policy: "work",
            assessed: "The offline model accepts every message.",
        });
        expect(outcome.text).toMatch(/^No rule of the Policy is enabled, so/);
    });

    it("says for each enabled rule why it did not match, from the detail the Decision recorded", () => {
        const detail =
            "The rule failed-builds needs fields.status to be failed, and it is passed.";

        const outcome = messageOutcome(
            {
                id: "d-ci:1",
                triggerId: "ci:1",
                threadKey: "ci:build-main",
                kind: "ignore",
                reason: "no_rule_matches",
                detail,
                policyVersion: "p1",
                at: "2026-12-01T10:00:01.000Z",
            },
            event
        );

        expect(outcome.code).toBe("no_rule_matches");
        expect(outcome.text).toContain(
            `none matches this event. ${detail} To see what each rule decides`
        );
    });

    const policy: PolicyConfig = {
        mode: "auto",
        rules: [],
        sources: {
            console: {
                allowed: [{ id: "operator" }],
                bots: [],
                admission: {},
            },
        },
        tools: [],
    };

    it("holds one row for a request that was accepted, reported on and ended, and one for a message without work", () =>
        Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const { store } = yield* engineHarness(
                        policy,
                        Assessment.Ignore({ reason: "no" })
                    );

                    yield* store.saveTrigger(event);
                    yield* store.saveDecision({
                        id: "d-accept",
                        triggerId: "console:1",
                        threadKey: "console:c1",
                        kind: "accept",
                        reason: "asked",
                        policyVersion: "p1",
                        ticketId: "k-1",
                        at: "2026-12-01T10:00:00.000Z",
                    });
                    yield* store.saveDecision({
                        id: "d-ignore",
                        triggerId: "ci:1",
                        threadKey: "ci:build-main",
                        kind: "ignore",
                        reason: "mode_off",
                        policyVersion: "p1",
                        at: "2026-12-01T10:05:00.000Z",
                    });

                    const ended = row("k-1", {
                        open: false,
                        latest: {
                            state: "ready",
                            at: "2026-12-01T10:01:00.000Z",
                            text: "Done.",
                        },
                        ended: {
                            by: "executor",
                            outcome: "completed",
                            at: "2026-12-01T10:02:00.000Z",
                        },
                    });

                    expect(
                        (yield* recentOutcomes(store, [ended])).map(
                            (outcome) => [
                                outcome.id,
                                outcome.family,
                                outcome.state,
                            ]
                        )
                    ).toEqual([
                        ["d-ignore", "decision", "ignore"],
                        ["k-1", "ended", "completed"],
                    ]);
                })
            )
        ));
});

describe("what a page reads of the records", () => {
    it("shows a sender's own words with who wrote them, and never the host's header or its quote marks", () => {
        expect(
            inputParts(
                '[person Operator, message console:ccc41426]\n> call builds_echo {"text":"hi"}\n> second line'
            )
        ).toEqual([
            {
                type: "text",
                text: 'call builds_echo {"text":"hi"}\nsecond line',
                from: { kind: "person", name: "Operator", context: false },
            },
        ]);

        expect(
            inputParts(
                "A note of the host.\n[context, event Jenkins, message ci:7]\n> Build 7 failed."
            )
        ).toEqual([
            { type: "text", text: "A note of the host." },
            {
                type: "text",
                text: "Build 7 failed.",
                from: { kind: "event", name: "Jenkins", context: true },
            },
        ]);
    });

    it("answers the newest 100 ended Tickets, or as many as the page asks for, up to 1000", () => {
        expect(endedLimit(null)).toBe(100);
        expect(endedLimit("300")).toBe(300);
        expect(endedLimit("5000")).toBe(1000);
        expect(endedLimit("-3")).toBe(100);
        expect(endedLimit("many")).toBe(100);
    });
});
