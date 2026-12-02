// Tests of what the Overview tells a person from the first moment: a part that does not work is in `needsPerson`
// before any Ticket exists, a message between its 202 and its Decision shows as being judged, and a refusal of
// the Policy reads as a sentence with the command that changes it.
import { Effect, Logger } from "effect";
import { describe, expect, it } from "vitest";
import {
    decisionEntry,
    decisionView,
    JUDGING_TEXT,
    recentActivity,
} from "../../src/admin/activity.ts";
import { adminReads } from "../../src/admin/api.ts";
import { HealthBoard } from "../../src/core/health.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { MemoryReceipts } from "../../src/core/outbox.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import {
    REFUSAL_CODES,
    reasonText,
    refusalSentence,
} from "../../src/core/policy/reasons.ts";
import { Assessment } from "../../src/core/ports.ts";
import { Activities } from "../../src/executor/activity.ts";
import { engineHarness } from "../support/harness.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { ci: { allowed: [], bots: [], admission: {} } },
    tools: [],
};

const event = (id: string, at: string, sender = "jenkins"): Trigger => ({
    id: `ci:${id}`,
    source: "ci",
    threads: ["ci:build-main"],
    actor: { source: "ci", id: sender, human: false, name: sender },
    scope: { row: "events", observed: true },
    text: `The build ${id} failed.`,
    channels: [],
    at,
});

const run = <A>(body: Effect.Effect<A, unknown, never>) =>
    Effect.runPromise(body);

const harness = engineHarness(policy, Assessment.Ignore({ reason: "no" }));

describe("the Overview's needsPerson", () => {
    it("holds a model that does not answer from the first moment the board knows it, with no Ticket at all", () =>
        run(
            Effect.scoped(
                Effect.gen(function* () {
                    const h = yield* harness;

                    const { reads, board } = yield* Effect.gen(function* () {
                        return {
                            reads: yield* adminReads,
                            board: yield* HealthBoard,
                        };
                    }).pipe(
                        Effect.provide(HealthBoard.layer),
                        Effect.provide(Activities.layer),
                        Effect.provide(MemoryReceipts),
                        Effect.provideContext(h.context)
                    );

                    expect((yield* reads.overview).needsPerson).toEqual([]);

                    yield* board.report("timers", "ok", "");
                    yield* board.report(
                        "model: assessor",
                        "degraded",
                        "The model endpoint http://127.0.0.1:9/v1 did not answer."
                    );
                    yield* board.report("effects", "error", "loop failed");

                    expect((yield* reads.overview).needsPerson).toMatchObject([
                        {
                            kind: "part",
                            name: "model: assessor",
                            state: "degraded",
                            detail: "The model endpoint http://127.0.0.1:9/v1 did not answer.",
                        },
                        { kind: "part", name: "effects", state: "error" },
                    ]);
                })
            )
        ));
});

describe("a message between its 202 and its Decision", () => {
    it("shows in the activity as being judged or waiting, from the Thread record alone, until its Decision is there", () =>
        run(
            Effect.scoped(
                Effect.gen(function* () {
                    const { store, engine } = yield* harness;
                    const first = event("1", "2026-12-01T10:00:00.000Z");
                    const second = event("2", "2026-12-01T10:00:05.000Z");

                    yield* store.saveTrigger(first);
                    yield* store.saveTrigger(second);
                    yield* store.saveThread({
                        key: "ci:build-main",
                        triggerIds: [first.id, second.id],
                        members: {},
                        ended: [],
                        evaluating: [first.id],
                        queued: [second.id],
                    });

                    expect(yield* recentActivity(store)).toEqual([
                        {
                            id: "ci:2:judging",
                            at: Date.parse(second.at),
                            kind: "judging",
                            state: "queued",
                            title: "The build 2 failed.",
                            text: JUDGING_TEXT.queued,
                            actor: "jenkins",
                            source: "ci",
                            triggerId: "ci:2",
                        },
                        expect.objectContaining({
                            id: "ci:1:judging",
                            state: "evaluating",
                            text: JUDGING_TEXT.evaluating,
                        }),
                    ]);

                    // The real path: once the Engine decided a message, only its Decision shows.
                    const third: Trigger = {
                        ...event("3", "2026-12-01T10:01:00.000Z"),
                        threads: ["ci:other"],
                    };

                    yield* engine.receive(third);

                    const after = yield* recentActivity(store);

                    expect(
                        after.filter((entry) => entry.triggerId === "ci:3")
                    ).toMatchObject([{ kind: "decision", state: "ignore" }]);
                })
            )
        ));
});

describe("a refusal of the Policy, as a person reads it", () => {
    const refused = (reason: string) => ({
        id: "d-ci:1",
        triggerId: "ci:1",
        threadKey: "ci:build-main",
        kind: "ignore" as const,
        reason,
        policyVersion: "p1",
        at: "2026-12-01T10:00:00.000Z",
    });

    it("has one sentence for every code, with what happened and the command or the place that changes it", () => {
        const machine = event("1", "2026-12-01T10:00:00.000Z");

        const person: Trigger = {
            ...machine,
            source: "ops",
            actor: { source: "ops", id: "u-7", human: true, name: "Sam" },
            scope: { row: "channel", observed: true },
        };

        expect(
            Object.fromEntries(
                REFUSAL_CODES.map((code) => [
                    code,
                    refusalSentence(
                        code,
                        code === "bot_not_listed" || code === "mode_off"
                            ? machine
                            : person
                    ),
                ])
            )
        ).toEqual({
            bot_not_listed:
                "This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins",
            not_allowed:
                "This person is not on the allowed list of ops, and haumea takes no work from other people here. Add the person: haumea policy allow ops u-7. To take such messages from everyone, change the row channel in the admission table of ops (the dashboard's Policy page).",
            not_addressed:
                "The message was not addressed to haumea, and haumea does not act on such messages here. Mention haumea in the message, or change the row channel in the admission table of ops (the dashboard's Policy page).",
            no_rule_matches:
                "Rules of the Policy are enabled, and none matches this event: the `when` of each rule leaves it out. To see what each rule decides for an event: haumea policy rule test <source> '<event json>'. To add a rule that matches: haumea policy rule add <id> --when source=<source>, or use the dashboard's Policy page.",
            mode_off:
                "The accept mode of the Policy is off, so haumea does not act on events by itself. Change it: haumea policy mode observe",
            admission_ignored:
                "The Policy ignores events without a sender here. To have them judged, change the row channel in the admission table of ops (the dashboard's Policy page).",
            stop_refused:
                "The message asked to stop a Ticket, and nothing was stopped: only a person can stop a Ticket, and only one that is open on this Thread. To stop a Ticket yourself, open it in the dashboard and choose Stop.",
            stop_not_explicit:
                "The message asked to stop a Ticket, and nothing was stopped: only an allowed person who addresses haumea stops one. Mention haumea in the request, or add the person: haumea policy allow ops u-7. To stop a Ticket yourself, open it in the dashboard and choose Stop.",
        });
    });

    it("does not point to the admission table where the Source does not receive every message", () => {
        const direct: Trigger = {
            ...event("1", "2026-12-01T10:00:00.000Z"),
            actor: { source: "ci", id: "u-7", human: true },
            scope: { row: "dm", observed: false },
        };

        expect(refusalSentence("not_addressed", direct)).toBe(
            "The message was not addressed to haumea, and ci does not receive every message of this place, so it does not count. Mention haumea in the message."
        );
        expect(refusalSentence("not_allowed", direct)).toBe(
            "This person is not on the allowed list of ci, and haumea takes no work from other people here. Add the person: haumea policy allow ci u-7"
        );
    });

    it("keeps a reason that is a sentence already, and still reads when the message is gone", () => {
        expect(
            refusalSentence("The build is green.", undefined)
        ).toBeUndefined();
        expect(reasonText("The build is green.", undefined)).toBe(
            "The build is green."
        );
        expect(reasonText("bot_not_listed", undefined)).toBe(
            "This sender is a machine that is not on the bots list of <source>. Add it: haumea policy bot <source> <id>"
        );
    });

    it("gives the dashboard the sentence with the code: in the activity entry and in a Ticket's Decisions", () => {
        const trigger = event("1", "2026-12-01T10:00:00.000Z");
        const sentence = refusalSentence("bot_not_listed", trigger);

        expect(decisionEntry(refused("bot_not_listed"), trigger)).toMatchObject(
            { state: "ignore", code: "bot_not_listed", text: sentence }
        );
        expect(decisionView(refused("bot_not_listed"), trigger)).toMatchObject({
            reason: "bot_not_listed",
            said: sentence,
        });
        expect(
            decisionEntry(refused("The build is green."), trigger)
        ).not.toHaveProperty("code");
    });

    it("writes the sentence into the log line of the Decision, next to the code", () =>
        run(
            Effect.scoped(
                Effect.gen(function* () {
                    const lines: Array<unknown> = [];

                    const logger = Logger.make<unknown, void>(({ message }) => {
                        lines.push(message);
                    });

                    const { engine } = yield* harness;

                    yield* engine
                        .receive(event("9", "2026-12-01T10:00:00.000Z"))
                        .pipe(Effect.provide(Logger.layer([logger])));

                    expect(JSON.stringify(lines)).toContain(
                        '"reason":"bot_not_listed","message":"This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins"'
                    );
                })
            )
        ));
});
