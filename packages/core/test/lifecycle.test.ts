// Tests of the Ticket lifecycle: each transition, each refusal, and the follow-up work it owes, on plain records.
import { describe, expect, it } from "@effect/vitest";
import { current, isLive } from "../src/core/lifecycle/assignment.ts";
import { addInput, delivered, start } from "../src/core/lifecycle/execution.ts";
import { record } from "../src/core/lifecycle/report.ts";
import {
    exhausted,
    findingOf,
    restartCase,
    withRepair,
} from "../src/core/lifecycle/restart.ts";
import { Step, type Work } from "../src/core/lifecycle/step.ts";
import { end, open, replace, resume } from "../src/core/lifecycle/ticket.ts";
import { ask, confirmationOf, wait } from "../src/core/lifecycle/waiting.ts";
import type { Assignment } from "../src/core/models/assignment.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { Trigger } from "../src/core/models/trigger.ts";

const T0 = "2026-11-07T10:00:00.000Z";
const T1 = "2026-11-07T10:01:00.000Z";
const T2 = "2026-11-07T10:02:00.000Z";

const opened = open(
    {
        id: "k1",
        title: "fix checkout",
        mandate: {
            policyVersion: "p1",
            strength: "explicit",
            actor: { source: "teams", id: "alice", human: true },
            basis: { via: "addressed", source: "teams", row: "ops" },
            rules: [],
            scope: "fix checkout",
        },
        originTriggerId: "m1",
        thread: "teams:c1",
        channels: [{ source: "teams", address: "c1" }],
        inputs: [{ id: "m1", kind: "trigger", at: T0 }],
    },
    T0
);

/** The Ticket of a step that applied; fails the test on a refusal. */
const ticketOf = (step: Step): Ticket => {
    if (!Step.$is("Next")(step)) throw new Error(`refused: ${refusalOf(step)}`);

    return step.ticket;
};

const workOf = (step: Step): ReadonlyArray<string> =>
    Step.$is("Next")(step) ? step.work.map((entry: Work) => entry._tag) : [];

const refusalOf = (step: Step): string | undefined =>
    Step.$is("Refused")(step) ? step.reason : undefined;

const fresh = ticketOf(opened);
const running = ticketOf(start(fresh, "k1:a0", T0));

// Running, with the opening message delivered: nothing waits.
const idle = ticketOf(delivered(running, "k1:a0", ["m1"], T0));

const reported = (state: "waiting" | "progress" | "ready", at = T1) =>
    ticketOf(record(idle, "k1:a0", { state, text: state }, at, "running"));

const assignment = (ticket: Ticket): Assignment | undefined =>
    (ticket.assignments ?? []).at(-1);

describe("Ticket lifecycle", () => {
    it("opens a Ticket with a pending Assignment that owes its launch", () => {
        expect(assignment(fresh)?.state).toBe("pending");
        expect(fresh.undelivered).toEqual(["m1"]);
        expect(workOf(opened)).toEqual(["Start"]);
    });

    it("names why the current-Assignment check refuses", () => {
        const ended = ticketOf(
            end(running, { by: "person", outcome: "stopped" }, "stop", T1)
        );

        const cases: ReadonlyArray<
            [Ticket | undefined, string, "running" | "live" | "pending", string]
        > = [
            [undefined, "k1:a0", "live", "gone"],
            [ended, "k1:a0", "live", "ended"],
            [running, "k1:a9", "live", "not-current"],
            [fresh, "k1:a0", "running", "not-started"],
            [running, "k1:a0", "pending", "finished"],
        ];

        for (const [ticket, id, need, reason] of cases) {
            const found = current(ticket, id, need);

            expect(isLive(found) ? "live" : found.reason).toBe(reason);
        }

        expect(isLive(current(running, "k1:a0", "running"))).toBe(true);
    });

    it("starts a pending Assignment once and owes delivery of what waits", () => {
        const started = start(fresh, "k1:a0", T0);

        expect(assignment(ticketOf(started))).toMatchObject({
            state: "running",
            startedAt: T0,
        });
        expect(workOf(started)).toEqual(["Deliver"]);
        expect(
            assignment(ticketOf(start(running, "k1:a0", T2)))?.startedAt
        ).toBe(T0);
    });

    it("refuses a delivery to an Assignment that has not started", () => {
        expect(refusalOf(delivered(fresh, "k1:a0", ["m1"], T1))).toBe(
            "not-started"
        );

        const done = ticketOf(delivered(running, "k1:a0", ["m1"], T1));

        expect(done.undelivered).toEqual([]);
        expect(done.inputs?.[0]?.deliveredTo).toBe("k1:a0");
    });

    it("adds an Input one time, and owes its delivery only when asked", () => {
        const input = { id: "m2", kind: "trigger" as const, at: T1 };

        expect(workOf(addInput(running, input, true))).toEqual(["Deliver"]);
        expect(workOf(addInput(running, input, false))).toEqual([]);

        const once = ticketOf(addInput(running, input, true));

        expect(ticketOf(addInput(once, input, true)).inputs).toHaveLength(2);
    });

    it("takes a worker's Report only from a running Assignment; the host's also from a pending one", () => {
        const input = { state: "blocked" as const, text: "cannot start" };

        expect(refusalOf(record(fresh, "k1:a0", input, T1, "running"))).toBe(
            "not-started"
        );
        expect(
            ticketOf(record(fresh, "k1:a0", input, T1, "live")).reports
        ).toHaveLength(1);
    });

    it("bounds the verify time of a ready Report", () => {
        const ready = record(
            running,
            "k1:a0",
            {
                state: "ready",
                text: "done",
                verify: { thread: " t ", minutes: 99999 },
            },
            T1,
            "running"
        );

        expect(ticketOf(ready).reports.at(-1)?.verify).toEqual({
            thread: "t",
            minutes: 1440,
        });
    });

    it("ends a Ticket, its live Assignments and its wait", () => {
        const waiting = ticketOf(
            wait(reported("ready"), "k1:a0", "dd:m1", T1, 1000)
        );

        const ended = end(
            waiting,
            { by: "executor", outcome: "completed" },
            "ready",
            T2
        );

        expect(ticketOf(ended).verifying).toBeUndefined();
        expect(assignment(ticketOf(ended))?.state).toBe("ended");
        expect(workOf(ended)).toEqual(["CancelWait", "Stop"]);
        expect(
            refusalOf(
                end(
                    ticketOf(ended),
                    { by: "person", outcome: "stopped" },
                    "x",
                    T2
                )
            )
        ).toBe("ended");
    });

    it("resumes an ended Ticket with a new Assignment that gets the message at its launch", () => {
        const ended = ticketOf(
            end(running, { by: "executor", outcome: "completed" }, "ready", T1)
        );

        const resumed = resume(
            ended,
            { id: "m3", kind: "trigger", at: T2 },
            T2
        );

        expect(ticketOf(resumed).ended).toBeUndefined();
        expect(assignment(ticketOf(resumed))).toMatchObject({
            id: "k1:a1",
            state: "pending",
        });
        expect(ticketOf(resumed).undelivered).toContain("m3");
        expect(workOf(resumed)).toEqual(["Start"]);
        expect(
            refusalOf(
                resume(running, { id: "m4", kind: "trigger", at: T2 }, T2)
            )
        ).toBe("not-current");
    });

    it("replaces a live Assignment; the new one gets the recovery note, and the old wait ends", () => {
        const waiting = ticketOf(
            wait(reported("ready"), "k1:a0", "dd:m1", T1, 1000)
        );

        const replaced = replace(waiting, "k1:a0", "host restarted", T2);
        const after = ticketOf(replaced);

        expect(after.assignments?.map((entry) => entry.state)).toEqual([
            "ended",
            "pending",
        ]);
        expect(after.verifying).toBeUndefined();
        expect(after.undelivered).toContain("note:restart:k1:a1");
        expect(workOf(replaced)).toEqual(["CancelWait", "Stop", "Start"]);
        expect(refusalOf(replace(waiting, "k1:a9", "x", T2))).toBe(
            "not-current"
        );
    });

    it("lets only the live wait of the current Assignment confirm or ask", () => {
        const waiting = ticketOf(
            wait(reported("ready"), "k1:a0", "dd:m1", T1, 1000)
        );

        const event: Trigger = {
            id: "e1",
            source: "dd",
            threads: ["dd:m1"],
            actor: { source: "dd", id: "", human: false },
            scope: { row: "dd", observed: true },
            text: "recovered",
            channels: [],
            signal: "recovered",
            at: T2,
        };

        expect(confirmationOf(waiting, event)).toBe("recovered");
        expect(ticketOf(ask(waiting, T1)).verifying?.asked).toBe(true);
        expect(refusalOf(ask(ticketOf(ask(waiting, T1)), T1))).toBe(
            "stale-wait"
        );
        expect(refusalOf(ask(waiting, T0))).toBe("stale-wait");

        // A wait whose Assignment is no longer current, such as one a replacement left behind, is not live.
        const orphan: Ticket = {
            ...ticketOf(replace(waiting, "k1:a0", "x", T2)),
            verifying: {
                assignmentId: "k1:a0",
                thread: "dd:m1",
                since: T1,
                until: T2,
            },
        };

        expect(confirmationOf(orphan, event)).toBeUndefined();
        expect(refusalOf(ask(orphan, T1))).toBe("stale-wait");
    });

    it("applies the restart rule", () => {
        const pendingInput = ticketOf(
            addInput(
                reported("waiting"),
                { id: "m2", kind: "trigger", at: T2 },
                false
            )
        );

        const overtaken = ticketOf(
            delivered(reported("waiting"), "k1:a0", [], T2)
        );

        expect(restartCase(undefined)).toBe("none");
        expect(restartCase(fresh)).toBe("launch");
        expect(restartCase(running)).toBe("replace");
        expect(restartCase(reported("progress"))).toBe("replace");
        expect(restartCase(reported("waiting"))).toBe("keep");
        expect(restartCase(pendingInput)).toBe("deliver");
        expect(restartCase(overtaken)).toBe("replace");
        // A pending launch the host gave up on (`blocked` by self-repair) waits for a person: no relaunch (as in dsh).
        expect(
            restartCase({
                ...fresh,
                assignments: [
                    {
                        ...(fresh.assignments ?? [])[0]!,
                        report: {
                            state: "blocked",
                            text: "gave up",
                            at: "2026-11-07T10:05:00.000Z",
                        },
                    },
                ],
            })
        ).toBe("none");
    });

    it("finds work that nothing owns, and counts repairs since the latest Report", () => {
        const none = { launch: false, delivery: false };

        expect(findingOf(fresh, none)).toBe("launch");
        expect(findingOf(fresh, { ...none, launch: true })).toBeUndefined();
        expect(findingOf(running, none)).toBe("delivery");
        expect(
            findingOf(ticketOf(delivered(running, "k1:a0", ["m1"], T1)), none)
        ).toBe("run");
        expect(
            findingOf(ticketOf(delivered(running, "k1:a0", ["m1"], T1)), {
                ...none,
                session: "k1:a0",
            })
        ).toBeUndefined();
        expect(
            findingOf(
                ticketOf(delivered(reported("waiting"), "k1:a0", ["m1"], T0)),
                none
            )
        ).toBeUndefined();

        const twice = withRepair(
            withRepair(running, "run", "k1:a0", T1),
            "run",
            "k1:a0",
            T2
        );

        expect(exhausted(withRepair(running, "run", "k1:a0", T1), "run")).toBe(
            false
        );
        expect(exhausted(twice, "run")).toBe(true);
        expect(exhausted(twice, "launch")).toBe(false);
    });
});
