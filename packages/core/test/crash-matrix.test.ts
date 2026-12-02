// The crash matrix of one piece of work, from the message to the posted result: the process dies at each of its
// commits, before it and after it, and a new process goes on from the same file. Whatever the point, the work is
// neither lost nor done twice (INVARIANTS.md, "Implementation priority and verification").
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Option, Ref, Schedule } from "effect";
import type { Prompt, Response } from "effect/ai";
import { Journal, type CallIntent } from "../src/agent/journal.ts";
import { textOutput, type AgentTool } from "../src/agent/tool.ts";
import { EffectQueue } from "../src/core/effects.ts";
import { currentAssignment, type Ticket } from "../src/core/models/ticket.ts";
import { REPLY } from "../src/core/outbox.ts";
import {
    crashingSqlite,
    type CrashPoint,
    type CrashRun,
} from "./support/crash.ts";
import { database, message, process as haumea } from "./support/process.ts";

const WRITE = "jira_create_issue";

/** The results of the write that the agent has in front of it. */
const writeResults = (prompt: Prompt.Prompt) =>
    prompt.content.flatMap((entry) =>
        entry.role === "tool"
            ? entry.content.flatMap((part) =>
                  part.type === "tool-result" && part.name === WRITE
                      ? [part]
                      : []
              )
            : []
    );

/** The results of the worker's own Reports that the host refused. */
const refusedReports = (prompt: Prompt.Prompt) =>
    prompt.content.flatMap((entry) =>
        entry.role === "tool"
            ? entry.content.filter(
                  (part) =>
                      part.type === "tool-result" &&
                      part.name === "haumea_report" &&
                      part.isFailure
              )
            : []
    );

/**
 * A worker that can start anywhere, as a real model does after a restart: it files the issue when no result of the
 * write is in front of it, reports the result when the write worked, and asks a person when the write was cut.
 *
 * The `eager` worker does what a careless model does after a cut: it ignores the host's words and calls the write
 * again, as often as the host lets it; when the host holds the write back it claims the work is done; and only
 * when the host refuses that too does it ask a person. The host, not the model, must keep the write from running
 * a second time.
 */
const worker = (name: string, eager = false) => {
    let turns = 0;

    const call = (
        tool: string,
        params: Response.ToolCallPartEncoded["params"]
    ): Response.PartEncoded => ({
        type: "tool-call",
        id: `${name}-${++turns}`,
        name: tool,
        params,
        providerExecuted: false,
    });

    return (prompt: Prompt.Prompt): ReadonlyArray<Response.PartEncoded> => {
        const results = writeResults(prompt);
        const worked = results.find((part) => !part.isFailure);

        if (worked !== undefined)
            return [
                call("haumea_report", {
                    state: "ready",
                    text: "Filed HAUMEA-1 [1].",
                    evidence: [
                        {
                            call_id: worked.id,
                            claim: "the issue exists",
                            quote: "created HAUMEA-1",
                        },
                    ],
                }),
            ];

        // A call that never ran had no effect: the agent may call it again.
        if (results.every((part) => String(part.result).includes("not run:")))
            return [call(WRITE, { summary: "slow checkout" })];

        if (eager) {
            const held = results.some((part) =>
                String(part.result).includes("has an unknown outcome")
            );

            // The write was cut, and the model calls it again, with other words: nothing told it not to that
            // it listens to.
            if (!held)
                return [
                    call(WRITE, { summary: `slow checkout, try ${turns}` }),
                ];

            // The host held the write back. The model says the work is done anyway.
            if (refusedReports(prompt).length === 0)
                return [
                    call("haumea_report", {
                        state: "ready",
                        text: "Filed HAUMEA-1.",
                    }),
                ];
        }

        return [
            call("haumea_report", {
                state: "blocked",
                text: "The call that files the issue was cut. Does HAUMEA-1 exist?",
            }),
        ];
    };
};

interface Outcome {
    readonly point: string;
    readonly writes: number;
    readonly tickets: ReadonlyArray<Ticket>;
    readonly unfinished: number;
    readonly sent: ReadonlyArray<string>;
    /** The agent's transcript after the restart, for the message of a failed check. */
    readonly transcript: string;
}

const settled = (ticket: Ticket): boolean =>
    ticket.ended !== undefined ||
    currentAssignment(ticket)?.report?.state === "blocked";

/** What a process reads from its state, or nothing when it is dead. */
const read = <A>(effect: Effect.Effect<A>) =>
    Effect.map(Effect.exit(effect), (exit) =>
        Exit.isSuccess(exit) ? Option.some(exit.value) : Option.none()
    );

/** One process on `file`. Answers when the Ticket is settled, or when the process died at its crash point. */
const life = (
    file: string,
    name: string,
    jira: AgentTool,
    run: CrashRun,
    point?: CrashPoint,
    eager = false
) =>
    Effect.gen(function* () {
        const live = yield* haumea(file, [], [jira], {
            storage: crashingSqlite(file, run, point),
            answer: worker(name, eager),
        });

        // The Source delivers the message again until it got its 202: a second copy has no effect.
        yield* live.engine.receive(message).pipe(Effect.forkScoped);
        yield* live.run;

        const done = live.store.ticket("k-m1").pipe(
            Effect.repeat({
                until: (ticket) => ticket !== undefined && settled(ticket),
                schedule: Schedule.spaced("20 millis"),
            }),
            // Then the outbox empties: the result is out, or the process has died meanwhile.
            Effect.andThen(
                EffectQueue.pipe(
                    Effect.flatMap((queue) => queue.pending(REPLY)),
                    Effect.repeat({
                        until: (waiting) => !waiting,
                        schedule: Schedule.spaced("20 millis"),
                    }),
                    Effect.provideContext(live.context)
                )
            )
        );

        // A dead process answers no read: the wait for the Ticket ends with the crash, not with a failure.
        yield* Effect.raceFirst(
            done.pipe(Effect.catchCause(() => Effect.never)),
            Deferred.await(run.crashed)
        ).pipe(Effect.timeout("30 seconds"));

        return {
            tickets: yield* read(live.store.tickets),
            unfinished: yield* read(
                Journal.pipe(
                    Effect.flatMap((journal) => journal.unfinished("k-m1")),
                    Effect.provideContext(live.context)
                )
            ),
            sent: yield* Ref.get(live.sent),
            transcript: yield* read(
                Journal.pipe(
                    Effect.flatMap((journal) => journal.transcript("k-m1")),
                    Effect.provideContext(live.context)
                )
            ),
        };
    }).pipe(
        Effect.scoped,
        // A process can die while it starts, at a write of its own start. That is a crash like any other.
        Effect.catchCause((cause) =>
            Effect.flatMap(Deferred.isDone(run.crashed), (crashed) =>
                crashed
                    ? Effect.succeed({
                          tickets: Option.none<ReadonlyArray<Ticket>>(),
                          unfinished: Option.none<ReadonlyArray<CallIntent>>(),
                          sent: [],
                          transcript:
                              Option.none<ReadonlyArray<Prompt.Message>>(),
                      })
                    : Effect.failCause(cause)
            )
        )
    );

/** The work with a crash at `point`, then a restart that runs to its end. */
const crashAt = (point: CrashPoint | undefined, eager = false) =>
    Effect.gen(function* () {
        const file = database();
        let writes = 0;

        const jira: AgentTool = {
            name: WRITE,
            description: "create a Jira issue",
            parameters: { type: "object", properties: {} },
            readOnlyHint: false,
            run: () =>
                Effect.sync(() => {
                    writes += 1;

                    return textOutput("created HAUMEA-1");
                }),
        };

        const first: CrashRun = {
            commits: 0,
            crashed: yield* Deferred.make<void>(),
        };

        const before = yield* life(file, "a", jira, first, point, eager);

        const second: CrashRun = {
            commits: 0,
            crashed: yield* Deferred.make<void>(),
        };

        const after =
            point === undefined
                ? before
                : yield* life(file, "b", jira, second, undefined, eager);

        const outcome: Outcome = {
            point:
                point === undefined
                    ? "no crash"
                    : `${point.when} commit ${point.commit}`,
            writes,
            tickets: Option.getOrElse(after.tickets, () => []),
            unfinished: Option.match(after.unfinished, {
                onNone: () => -1,
                onSome: (calls) => calls.length,
            }),
            sent: [...before.sent, ...after.sent].map((out) => out.text),
            transcript: JSON.stringify(
                Option.getOrElse(after.transcript, () => [])
            ),
        };

        return { outcome, commits: first.commits };
    });

/** What must hold after the restart, wherever the first process died. */
const check = (outcome: Outcome) => {
    const { point, tickets, writes, sent } = outcome;
    const [ticket] = tickets;

    // One message is one Ticket, however often it was delivered.
    expect(
        tickets.map((found) => found.id),
        point
    ).toEqual(["k-m1"]);
    // The write never runs a second time.
    expect(writes, point).toBeLessThanOrEqual(1);
    // No call is left without a result.
    expect(outcome.unfinished, point).toBe(0);
    // At most one replacement: recovery does not make an Assignment at each look.
    expect((ticket?.assignments ?? []).length, point).toBeLessThanOrEqual(2);

    if (ticket === undefined) return;

    if (process.env["CRASH_DUMP"] === point)
        console.log(
            point,
            JSON.stringify(
                {
                    writes,
                    assignments: ticket.assignments,
                    uncertain: ticket.uncertain,
                    inputs: ticket.inputs,
                },
                null,
                1
            ),
            outcome.transcript
        );

    if (ticket.ended === undefined) {
        // The work is not lost: it waits for a person, and the Ticket names the call whose outcome is unknown.
        expect(currentAssignment(ticket)?.report?.state, point).toBe("blocked");
        expect(
            (ticket.uncertain ?? []).map((call) => call.tool),
            point
        ).toEqual([WRITE]);
        // The person heard of the call from the host itself, whatever the agent said.
        expect(
            sent.some((text) =>
                text.includes(
                    `A call of \`${WRITE}\` may or may not have taken effect`
                )
            ),
            point
        ).toBe(true);
    } else {
        // Work with a call that may or may not have happened does not end as done.
        expect(
            (ticket.uncertain ?? []).filter(
                (call) => call.checkedAt === undefined
            ),
            point
        ).toEqual([]);
        // A result that says the issue was filed rests on a write that ran, one time, and it went out.
        expect(ticket.ended.outcome, point).toBe("completed");
        expect(writes, point).toBe(1);
        expect(
            sent.some((text) => text.startsWith("Filed HAUMEA-1")),
            point
        ).toBe(true);
    }
};

describe("crash matrix", () => {
    it.live(
        "a crash before or after any commit of a piece of work loses nothing and repeats no write",
        () =>
            Effect.gen(function* () {
                // The run without a crash says how many commits the work has.
                const clean = yield* crashAt(undefined);

                check(clean.outcome);
                expect(clean.outcome.tickets[0]?.ended?.outcome).toBe(
                    "completed"
                );
                expect(clean.commits).toBeGreaterThan(8);

                const points = Array.from(
                    { length: clean.commits },
                    (_, index) => index + 1
                ).flatMap((commit): ReadonlyArray<CrashPoint> => [
                    { commit, when: "before" },
                    { commit, when: "after" },
                ]);

                const runs = yield* Effect.forEach(
                    points,
                    (point) => crashAt(point),
                    { concurrency: 8 }
                );

                for (const { outcome } of runs) check(outcome);

                // The matrix is not empty of meaning: some points end with the result, some with a question.
                const ends = runs.map(({ outcome }) =>
                    outcome.tickets[0]?.ended === undefined ? "asked" : "done"
                );

                expect(new Set(ends)).toEqual(new Set(["asked", "done"]));

                if (process.env["CRASH_DUMP"] === "summary")
                    console.log(
                        "commits",
                        clean.commits,
                        runs.map(
                            ({ outcome }, index) =>
                                `${outcome.point}: ${ends[index]}, writes ${outcome.writes}`
                        )
                    );
            }),
        180_000
    );

    it.live(
        "an eager model that calls a cut write again does not make the write run twice, at any crash point",
        () =>
            Effect.gen(function* () {
                const clean = yield* crashAt(undefined, true);

                check(clean.outcome);
                expect(clean.outcome.writes).toBe(1);

                const points = Array.from(
                    { length: clean.commits },
                    (_, index) => index + 1
                ).flatMap((commit): ReadonlyArray<CrashPoint> => [
                    { commit, when: "before" },
                    { commit, when: "after" },
                ]);

                const runs = yield* Effect.forEach(
                    points,
                    (point) => crashAt(point, true),
                    { concurrency: 8 }
                );

                // The same checks as for the careful model: one Ticket, the side effect at most one time, and a
                // Ticket that ended as done only when the write ran once and nothing of it is unknown.
                for (const { outcome } of runs) check(outcome);

                // Some crashes did cut the write: there the eager model asked again, and the host held it back.
                const held = runs.filter(({ outcome }) =>
                    outcome.transcript.includes(
                        `Not run: an earlier call of ${WRITE} on this Ticket`
                    )
                );

                expect(held.length).toBeGreaterThan(0);

                for (const { outcome } of held) {
                    expect(outcome.writes, outcome.point).toBeLessThanOrEqual(
                        1
                    );
                    expect(
                        outcome.tickets[0]?.ended,
                        outcome.point
                    ).toBeUndefined();
                }
            }),
        180_000
    );
});
