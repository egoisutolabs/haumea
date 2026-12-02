// Tests of the trace of a Ticket as a tree on one time axis, and of its story in one line: a request holds the
// turns it caused, a turn its calls, a call the wait for a person as a span of its own; a turn that reported ends
// at its Report; and the story says asked, judged, called, waited, result with the truth of each.
import { type Schema } from "effect";
import { Prompt } from "effect/ai";
import { describe, expect, it } from "vitest";
import type { CallRecord } from "../../src/admin/tickets/calls.ts";
import { storyOf, traceOf } from "../../src/admin/tickets/trace.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const at = (ms: number) => new Date(T0 + ms).toISOString();

const message = (id: string, text: string, ms: number): Trigger => ({
    id,
    source: "console",
    threads: ["console:c1"],
    actor: { source: "console", id: "operator", human: true, name: "Dana" },
    addressed: "direct",
    scope: { row: "direct", observed: false },
    text,
    channels: [{ source: "console", address: "c1" }],
    at: at(ms),
});

const read = (id: string, text: string) =>
    Prompt.makeMessage("user", {
        content: [
            Prompt.makePart("text", {
                text: `[person Dana, message ${id}]\n> ${text}`,
            }),
        ],
    });

const call = (id: string, name: string, params: Schema.Json = {}) =>
    Prompt.makeMessage("assistant", {
        content: [
            Prompt.makePart("tool-call", {
                id,
                name,
                params,
                providerExecuted: false,
            }),
        ],
    });

const ticket = (change: Partial<Ticket> = {}): Ticket => ({
    id: "k-1",
    title: "Read LANG",
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "console", id: "operator", human: true, name: "Dana" },
        basis: { via: "addressed", source: "console", row: "direct" },
        rules: [],
        scope: "Read LANG",
    },
    originTriggerId: "console:m1",
    threads: ["console:c1"],
    channels: [{ source: "console", address: "c1" }],
    inputs: [
        { id: "console:m1", kind: "trigger", at: at(0) },
        { id: "console:m2", kind: "trigger", at: at(200_000) },
    ],
    reports: [
        { state: "ready", text: "en_US.UTF-8", at: at(125_000) },
        { state: "blocked", text: "no such job", at: at(201_000) },
    ],
    assignments: [{ id: "a-1", state: "running", createdAt: at(0) }],
    ...change,
});

const transcript = [
    read("console:m1", "read LANG"),
    call("c1", "builds_env", { name: "LANG" }),
    call("r1", "haumea_report", { state: "ready" }),
    read("console:m2", "now the job"),
    call("c2", "builds_fail"),
    call("r2", "haumea_report", { state: "blocked" }),
];

const calls: CallRecord[] = [
    {
        id: "c1",
        tool: "builds_env",
        input: '{"name":"LANG"}',
        output: "en_US.UTF-8",
        state: "done",
        messageId: "console:m1",
        startedAt: T0 + 121_000,
        endedAt: T0 + 121_002,
        approval: {
            id: "k-1:c1",
            state: "approve",
            askedAt: T0 + 1000,
            settledAt: T0 + 121_000,
            by: "Dana",
            claimed: true,
            through: "console",
        },
    },
    {
        id: "c2",
        tool: "builds_fail",
        input: "{}",
        output: "no such job",
        state: "failed",
        messageId: "console:m2",
        startedAt: T0 + 200_500,
        endedAt: T0 + 200_502,
    },
];

const triggers = [
    message("console:m1", "read LANG", 0),
    message("console:m2", "now the job", 200_000),
];

describe("the trace of a piece of work", () => {
    const spans = traceOf(ticket(), triggers, transcript, calls);
    const span = (id: string) => spans.find((entry) => entry.id === id);

    it("nests each request, its turns, their calls, and the wait for a person apart from the run of the tool", () => {
        expect(
            spans.map((entry) => [entry.id, entry.parent, entry.kind])
        ).toEqual([
            ["request:console:m1", undefined, "request"],
            ["turn:1", "request:console:m1", "turn"],
            ["call:c1", "turn:1", "call"],
            ["wait:c1", "call:c1", "wait"],
            ["run:c1", "call:c1", "run"],
            ["turn:2", "request:console:m1", "turn"],
            ["report:0:0", "request:console:m1", "report"],
            ["request:console:m2", undefined, "request"],
            ["turn:3", "request:console:m2", "turn"],
            // A call that asked nobody is one bar: no segments repeat it.
            ["call:c2", "turn:3", "call"],
            ["turn:4", "request:console:m2", "turn"],
            ["report:1:0", "request:console:m2", "report"],
        ]);
    });

    it("gives the wait and the run their recorded times, and a turn the times of what stands around it", () => {
        expect(span("wait:c1")).toMatchObject({
            startedAt: T0 + 1000,
            endedAt: T0 + 121_000,
            state: "approve",
            label: "waited for a person",
        });
        expect(span("run:c1")).toMatchObject({
            startedAt: T0 + 121_000,
            endedAt: T0 + 121_002,
        });
        // A model turn has no recorded time: its span says so, and runs from the request to its first call.
        expect(span("turn:1")).toMatchObject({
            startedAt: T0,
            endedAt: T0 + 121_002,
            inferred: true,
        });
        // The turn that reported ends when its Report was recorded, not "now".
        expect(span("turn:2")).toMatchObject({
            startedAt: T0 + 121_002,
            endedAt: T0 + 125_000,
        });
        expect(span("call:c2")).toMatchObject({ state: "failed" });
    });

    it("says that a wait still waits while its Approval is pending", () => {
        const pending = traceOf(
            ticket({ reports: [] }),
            triggers,
            [read("console:m1", "read LANG"), call("c1", "builds_env")],
            [
                {
                    id: "c1",
                    tool: "builds_env",
                    input: "{}",
                    state: "waiting",
                    approval: {
                        id: "k-1:c1",
                        state: "pending",
                        askedAt: T0 + 1000,
                    },
                },
            ]
        );

        expect(pending.find((entry) => entry.kind === "wait")).toMatchObject({
            label: "waits for a person",
            startedAt: T0 + 1000,
        });
        expect(
            pending.find((entry) => entry.kind === "wait")?.endedAt
        ).toBeUndefined();
    });
});

describe("the story of a piece of work", () => {
    const judged = { word: "accepted", detail: "a person's request" };

    it("says asked, judged, the calls with what failed, the wait with who answered, and how it ended", () => {
        const stops = storyOf(
            ticket({
                ended: {
                    by: "executor",
                    outcome: "completed",
                    at: at(210_000),
                },
            }),
            calls,
            judged,
            undefined
        );

        expect(stops.map((stop) => [stop.id, stop.word, stop.tone])).toEqual([
            ["asked", "asked", "done"],
            ["judged", "accepted", "done"],
            ["calls", "2 calls", "fault"],
            ["waited", "1 approval, 2 min", "done"],
            ["result", "completed", "done"],
        ]);
        expect(stops[0]?.detail).toBe("Dana · console");
        expect(stops[2]?.detail).toBe("1 failed");
        expect(stops[3]).toMatchObject({ detail: "Dana", span: "wait:c1" });
    });

    it("ends in 'failed' for work that waits because something went wrong, and never in 'needs you'", () => {
        const stops = storyOf(ticket(), calls.slice(1), judged, {
            kind: "failed-tool",
            group: "failed",
            said: "builds_fail ran and failed: no such job",
            since: T0 + 201_000,
            late: false,
            actions: ["retry"],
        });

        expect(stops.at(-1)).toMatchObject({
            id: "result",
            word: "failed",
            tone: "fault",
        });
    });

    it("says one time that work waits for a person while its Approval is pending", () => {
        const stops = storyOf(
            ticket({ reports: [] }),
            [
                {
                    id: "c1",
                    tool: "builds_env",
                    input: "{}",
                    state: "waiting",
                    approval: { id: "k-1:c1", state: "pending", askedAt: T0 },
                },
            ],
            judged,
            {
                kind: "approval",
                group: "decision",
                said: "The agent wants to run builds_env and asks first.",
                since: T0,
                late: false,
                actions: ["approve", "deny"],
            }
        );

        expect(stops.map((stop) => stop.id)).toEqual([
            "asked",
            "judged",
            "calls",
            "waited",
        ]);
        expect(stops.at(-1)).toMatchObject({
            word: "waits for a person",
            tone: "act",
        });
    });
});
