// Tests of schedules (design part C, as Claude Code's scheduled routines): a cron makes a Trigger of the `schedule`
// Source, which the Policy's admission table admits and the judge accepts only under the schedule's rule.
import { describe, expect, it } from "@effect/vitest";
import { Effect, type Schema } from "effect";
import { TestClock } from "effect/testing";
import { decodeConfig } from "../src/app/config.ts";
import type { Schedule } from "../src/core/models/schedule.ts";
import type { AcceptMode, PolicyConfig } from "../src/core/policy/config.ts";
import { Assessment } from "../src/core/ports.ts";
import { CATCH_UP_MS, firing, nextFire } from "../src/core/schedules.ts";
import { engineHarness } from "./support/harness.ts";

const schedule: Schedule = {
    id: "monday-alerts",
    cron: "0 9 * * 1",
    tz: "Europe/Berlin",
    text: "Summarize the open alerts of last week.",
    post: { source: "teams", address: "c1" },
    rule: "alert-summary",
};

const policy = (mode: AcceptMode): PolicyConfig => ({
    mode,
    rules: [
        {
            id: "alert-summary",
            name: "Alert summary",
            enabled: true,
            instruction: "Summarize the open alerts.",
        },
        {
            id: "failed-ci",
            name: "Failed CI",
            enabled: true,
            instruction: "Triage CI.",
        },
    ],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
        schedule: {
            allowed: [],
            bots: [],
            admission: {
                "monday-alerts": { unlistedUnaddressed: "inferred" },
            },
        },
    },
    tools: [],
});

const accept = (rules: ReadonlyArray<string>) =>
    Assessment.Accept({
        title: "Weekly alerts",
        scope: "Summarize last week's alerts",
        rules,
        acknowledgement: "",
        reason: "a scheduled summary",
    });

const SUNDAY = Date.parse("2026-11-08T12:00:00Z");

/** Monday 09:00 in Berlin: 08:00 UTC in winter. */
const MONDAY = Date.parse("2026-11-09T08:00:00Z");

const WEEK = 7 * 24 * 60 * 60_000;

const THREAD = "schedule:monday-alerts";

const started = (mode: AcceptMode, rules: ReadonlyArray<string>) =>
    Effect.gen(function* () {
        yield* TestClock.setTime(SUNDAY);

        const harness = yield* engineHarness(policy(mode), accept(rules), {
            schedules: [schedule],
        });

        yield* harness.armed;

        const timerAt = Effect.map(
            harness.timers.due(Number.MAX_SAFE_INTEGER),
            (all) => all.find((timer) => timer.kind === "schedule")?.at
        );

        /** Fire the schedule at `at`, as the timer runner would, and run its Eval. */
        const runAt = (at: number) =>
            Effect.gen(function* () {
                yield* TestClock.setTime(at);
                yield* harness.fire(at);
                yield* harness.raw.drain(THREAD);
            });

        const reasons = Effect.map(harness.store.decisions(THREAD), (all) =>
            all.map((decision) => `${decision.kind}: ${decision.reason}`)
        );

        return { ...harness, timerAt, runAt, reasons };
    });

describe("schedule times", () => {
    it("fires at the cron's next time in its zone, strictly after the given time", () => {
        expect(nextFire(schedule, SUNDAY)).toBe(MONDAY);
        expect(nextFire(schedule, MONDAY)).toBe(MONDAY + WEEK);
        expect(nextFire({ ...schedule, tz: "UTC" }, SUNDAY)).toBe(
            MONDAY + 60 * 60_000
        );
    });

    it("runs on time or within the catch-up hour, records a longer miss, and skips while the last run is open", () => {
        expect(firing(MONDAY, MONDAY - 1, [])).toEqual({ kind: "early" });
        expect(firing(MONDAY, MONDAY, [])).toEqual({ kind: "run" });
        expect(firing(MONDAY, MONDAY + CATCH_UP_MS, [])).toEqual({
            kind: "run",
        });
        expect(firing(MONDAY, MONDAY + CATCH_UP_MS + 1, [])).toEqual({
            kind: "missed",
        });
        expect(firing(MONDAY, MONDAY, ["k-7"])).toEqual({
            kind: "skipped",
            ticketId: "k-7",
        });
    });
});

describe("schedules", () => {
    it.effect(
        "makes a Trigger of the schedule Source that the admission table admits, and a Ticket that posts to its conversation",
        () =>
            Effect.gen(function* () {
                const { store, timerAt, runAt } = yield* started("auto", [
                    "alert-summary",
                ]);

                expect(yield* timerAt).toBe(MONDAY);

                yield* runAt(MONDAY);

                const ticket = yield* store.ticket(
                    "k-schedule:monday-alerts:2026-11-09T08:00:00.000Z"
                );

                expect(ticket?.mandate).toMatchObject({
                    strength: "inferred",
                    rules: ["alert-summary"],
                    basis: {
                        via: "admission",
                        source: "schedule",
                        row: "monday-alerts",
                    },
                });
                expect(ticket?.channels).toEqual([schedule.post]);
                // The next run comes from the stored time: next Monday.
                expect(yield* timerAt).toBe(MONDAY + WEEK);
            })
    );

    it.effect(
        "is accepted only under its own rule, and only counts as wouldAccept in observe mode",
        () =>
            Effect.gen(function* () {
                const other = yield* started("auto", ["failed-ci"]);

                yield* other.runAt(MONDAY);
                expect(yield* other.reasons).toEqual([
                    "ignore: a run of this schedule is accepted only under its rule alert-summary",
                ]);

                const observing = yield* started("observe", ["alert-summary"]);

                yield* observing.runAt(MONDAY);

                const decisions = yield* observing.store.decisions(THREAD);

                expect(decisions[0]?.kind).toBe("ignore");
                expect(decisions[0]?.wouldAccept).toBe(true);
            })
    );

    it.effect(
        "skips a run while the last one is open, records one missed run after a long stop, and never runs a burst",
        () =>
            Effect.gen(function* () {
                const { timerAt, runAt, reasons } = yield* started("auto", [
                    "alert-summary",
                ]);

                yield* runAt(MONDAY);

                // The first run's Ticket is still open a week later.
                yield* runAt(MONDAY + WEEK);

                // Down for two weeks and a bit: the stored run is late by more than an hour.
                yield* runAt(MONDAY + 3 * WEEK + 2 * 60 * 60_000);

                expect((yield* reasons).slice(1)).toEqual([
                    "ignore: skipped: the previous run's Ticket k-schedule:monday-alerts:2026-11-09T08:00:00.000Z is still open",
                    "ignore: missed: the run of 2026-11-23T08:00:00.000Z was due while haumea was not running",
                ]);
                // One record for all that was missed, then the first time after now.
                expect(yield* timerAt).toBe(MONDAY + 4 * WEEK);
            })
    );

    it.effect("sets a timer that fires early again for the same time", () =>
        Effect.gen(function* () {
            const { fire, timerAt, reasons } = yield* started("auto", [
                "alert-summary",
            ]);

            yield* fire(Number.MAX_SAFE_INTEGER);

            expect(yield* timerAt).toBe(MONDAY);
            expect(yield* reasons).toEqual([]);
        })
    );
});

const config = (extra: Record<string, Schema.Json>) => ({
    models: { url: "u", apiKey: "k", worker: "w", assessor: "a" },
    sources: {
        teams: {
            kind: "teams",
            settings: { appId: "x", appPassword: "p", tenantId: "t" },
        },
    },
    policy: {
        mode: "auto",
        rules: [
            {
                id: "alert-summary",
                name: "Alerts",
                enabled: true,
                instruction: "Summarize.",
            },
        ],
        sources: {
            teams: { allowed: [], bots: [], admission: {} },
            schedule: {
                allowed: [],
                bots: [],
                admission: {
                    "monday-alerts": { unlistedUnaddressed: "inferred" },
                },
            },
        },
        tools: [],
    },
    schedules: [schedule],
    ...extra,
});

const problem = (value: Schema.Json) =>
    decodeConfig(JSON.stringify(value), {}).pipe(
        Effect.match({
            onFailure: (error) => error.message,
            onSuccess: () => "ok",
        })
    );

describe("schedules in the config", () => {
    it.effect(
        "loads a schedule the Policy admits, and refuses one it does not, with the line to add",
        () =>
            Effect.gen(function* () {
                expect(yield* problem(config({}))).toBe("ok");

                const unlisted = { ...schedule, id: "nightly" };

                expect(yield* problem(config({ schedules: [unlisted] }))).toBe(
                    'Schedule "nightly": the Policy does not admit it. Add policy.sources.schedule.admission["nightly"] = { "unlistedUnaddressed": "inferred" }'
                );
            })
    );

    it.effect(
        "refuses an unknown rule, a bad cron or zone, an unknown Source to post to, and a Source named schedule",
        () =>
            Effect.gen(function* () {
                expect(
                    yield* problem(
                        config({ schedules: [{ ...schedule, rule: "nope" }] })
                    )
                ).toBe(
                    'Schedule "monday-alerts": the Policy has no rule "nope"'
                );
                expect(
                    yield* problem(
                        config({
                            schedules: [{ ...schedule, cron: "every monday" }],
                        })
                    )
                ).toContain("is not valid");
                expect(
                    yield* problem(
                        config({
                            schedules: [{ ...schedule, tz: "Mars/Olympus" }],
                        })
                    )
                ).toContain("is not valid");
                expect(
                    yield* problem(
                        config({
                            schedules: [
                                {
                                    ...schedule,
                                    post: { source: "slack", address: "x" },
                                },
                            ],
                        })
                    )
                ).toContain(
                    'posts to "slack", which is not a configured Source'
                );
                expect(
                    yield* problem(
                        config({
                            sources: {
                                schedule: {
                                    kind: "teams",
                                    settings: {
                                        appId: "x",
                                        appPassword: "p",
                                        tenantId: "t",
                                    },
                                },
                            },
                        })
                    )
                ).toContain('"schedule" is haumea\'s own');
            })
    );
});
