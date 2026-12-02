// When a tool call started and when it ended, as the Journal keeps them: the intent's `at` and the outcome's
// `endedAt`, on the host's Clock. Their difference is the duration a person reads in the Ticket's trace. A call
// that a restart cut has no end time, because nobody saw it end. Checked on the memory Journal and on SQLite.
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";
import { describe } from "vitest";
import {
    errorOutput,
    textOutput,
    type AgentTool,
} from "../../src/agent/tool.ts";
import { loadPlugin } from "../../src/testing.ts";
import { RECORDS, toolRunFixture } from "../support/tool-run.ts";

const plain = (
    name: string,
    run: AgentTool["run"],
    reconcile?: AgentTool["reconcile"]
): AgentTool => {
    const tool = {
        name,
        description: name,
        parameters: {},
        readOnlyHint: false,
        run,
    };

    return reconcile === undefined ? tool : { ...tool, reconcile };
};

const fixture = (kind: (typeof RECORDS)[number]) =>
    Effect.gen(function* () {
        // A plugin tool that never answers: the host ends its call at the deadline.
        const stuck = yield* loadPlugin(
            (haumea) =>
                haumea.plugin({
                    name: "stuck",
                    tools: [
                        haumea.tool({
                            name: "deploy_wait",
                            description: "Wait for a deploy.",
                            parameters: Schema.Struct({}),
                            timeoutSeconds: 5,
                            run: () => Effect.never,
                        }),
                    ],
                }),
            { name: "stuck" }
        );

        return yield* toolRunFixture(
            kind,
            [
                plain("deploy_start", () =>
                    Effect.as(Effect.sleep("3 seconds"), textOutput("started"))
                ),
                plain("deploy_fail", () =>
                    Effect.as(
                        Effect.sleep("2 seconds"),
                        errorOutput("The deploy was refused.")
                    )
                ),
                ...stuck.tools,
            ],
            { deploy_start: "auto", deploy_fail: "auto", deploy_wait: "auto" }
        );
    });

/** The start, the end and the duration of a call, as its two Journal records give them. */
const times = (h: Effect.Success<ReturnType<typeof fixture>>, id: string) =>
    Effect.gen(function* () {
        const startedAt = (yield* h.journal.intent(h.ticket.id, id))?.at;
        const endedAt = (yield* h.journal.outcome(h.ticket.id, id))?.endedAt;

        return {
            startedAt,
            endedAt,
            ms:
                startedAt === undefined || endedAt === undefined
                    ? undefined
                    : endedAt - startedAt,
        };
    });

for (const kind of RECORDS)
    describe(`the times of a tool call, on ${kind}`, () => {
        it.effect(
            "records the end of a call that succeeded and of one that failed: the duration is end minus start",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind);

                    yield* TestClock.adjust("10 seconds");

                    const ok = yield* Effect.forkChild(
                        h.call("c1", "deploy_start")
                    );

                    yield* TestClock.adjust("3 seconds");
                    expect((yield* Fiber.join(ok)).isError).toBe(false);
                    expect(yield* times(h, "c1")).toEqual({
                        startedAt: 10_000,
                        endedAt: 13_000,
                        ms: 3_000,
                    });

                    const failed = yield* Effect.forkChild(
                        h.call("c2", "deploy_fail")
                    );

                    yield* TestClock.adjust("2 seconds");
                    expect((yield* Fiber.join(failed)).isError).toBe(true);
                    expect(yield* times(h, "c2")).toEqual({
                        startedAt: 13_000,
                        endedAt: 15_000,
                        ms: 2_000,
                    });
                })
        );

        it.effect(
            "records the deadline as the end of a call that never answered",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind);

                    const call = yield* Effect.forkChild(
                        h.call("c1", "deploy_wait")
                    );

                    yield* TestClock.adjust("5 seconds");

                    expect(yield* Fiber.join(call)).toMatchObject({
                        isError: true,
                        unknownOutcome: true,
                    });
                    expect((yield* times(h, "c1")).ms).toBe(5_000);
                    // The result the agent reads carries no time: it is the Journal's fact.
                    expect(yield* Fiber.join(call)).not.toHaveProperty(
                        "endedAt"
                    );
                })
        );

        it.effect(
            "gives a call that a restart cut no end time: nobody saw it end",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind);

                    // The process stopped after the intent and before any outcome.
                    yield* h.journal.begin({
                        id: "c1",
                        ticketId: h.ticket.id,
                        tool: "deploy_start",
                        args: {},
                        replay: "unsafe",
                        at: 1_000,
                    });

                    yield* TestClock.adjust("1 hour");
                    yield* h.recover;

                    const outcome = yield* h.journal.outcome(h.ticket.id, "c1");

                    expect(outcome?.unknownOutcome).toBe(true);
                    expect(yield* times(h, "c1")).toEqual({
                        startedAt: 1_000,
                        endedAt: undefined,
                        ms: undefined,
                    });
                })
        );
    });

it.effect(
    "reads an outcome that SQLite stored before outcomes had an end time",
    () =>
        Effect.gen(function* () {
            const h = yield* fixture("sqlite");
            const sql = h.sql;

            if (sql === undefined) throw new Error("no database");

            // The two bodies as haumea wrote them before 2026-12-01.
            const intent = JSON.stringify({
                id: "old",
                ticketId: h.ticket.id,
                tool: "deploy_start",
                args: {},
                replay: "unsafe",
            });

            const outcome = JSON.stringify({
                text: "started",
                isError: false,
                terminate: false,
            });

            yield* sql`INSERT INTO tool_calls (id, ticket_id, intent, outcome) VALUES ('old', ${h.ticket.id}, ${intent}, ${outcome})`;

            expect(yield* h.journal.outcome(h.ticket.id, "old")).toEqual({
                text: "started",
                isError: false,
                terminate: false,
            });
            expect(yield* times(h, "old")).toEqual({
                startedAt: undefined,
                endedAt: undefined,
                ms: undefined,
            });
        })
);
