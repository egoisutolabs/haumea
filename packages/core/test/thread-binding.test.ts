// The Thread a Ticket owns (a Source's `binds`): the Ticket waits for that Thread to close. A Thread that closed
// before the message came has no close left to wait for, so a Ticket opened on it ends with its own work. Without
// this, a kind that binds every event of an incident leaves a Ticket open for ever when a person asks a question
// after the incident is resolved.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const policy = {
    mode: "auto" as const,
    rules: [],
    sources: {
        incidents: { allowed: [{ id: "ana" }], bots: [], admission: {} },
    },
    tools: [],
};

const THREAD = "incidents:INC-7";

const question = (id: string, at: string) => ({
    id,
    source: "incidents",
    threads: [THREAD] as const,
    actor: { source: "incidents", id: "ana", human: true },
    addressed: "mention" as const,
    scope: { row: "incidents", observed: true },
    text: "@haumea why did it fail?",
    channels: [{ source: "incidents", address: "INC-7" }],
    at,
});

const harness = engineHarness(
    policy,
    Assessment.Accept({
        title: "Why it failed",
        scope: "Answer the question",
        rules: [],
        acknowledgement: "",
        reason: "asked",
    }),
    // The obvious `binds` of an incident kind: every event of an incident names the incident.
    { ownThread: (trigger) => trigger.threads[0] }
);

it.effect(
    "a Ticket opened on a Thread that closed before the message does not wait for a close, and ends with its work",
    () =>
        Effect.gen(function* () {
            const h = yield* harness;

            yield* h.raw.threadClosed(THREAD, "closed", "2026-12-01T10:00:00Z");
            yield* h.engine.receive(question("q1", "2026-12-01T11:00:00Z"));

            expect((yield* h.store.ticket("k-q1"))?.follows ?? []).toEqual([]);

            yield* h.engine.report("k-q1", { state: "ready", text: "Done" });

            expect((yield* h.store.ticket("k-q1"))?.ended?.outcome).toBe(
                "completed"
            );
        })
);

it.effect(
    "a Ticket opened on a Thread that is open owns it, and ends when the Thread closes",
    () =>
        Effect.gen(function* () {
            const h = yield* harness;

            yield* h.engine.receive(question("q1", "2026-12-01T11:00:00Z"));
            expect((yield* h.store.ticket("k-q1"))?.follows).toEqual([
                { thread: THREAD, own: true },
            ]);

            yield* h.engine.report("k-q1", { state: "ready", text: "Done" });
            expect((yield* h.store.ticket("k-q1"))?.ended).toBeUndefined();

            yield* h.raw.threadClosed(THREAD, "closed", "2026-12-01T12:00:00Z");
            expect((yield* h.store.ticket("k-q1"))?.ended?.outcome).toBe(
                "completed"
            );
        })
);

it.effect(
    "a Thread that its Source opened again is owned again: the old close is gone",
    () =>
        Effect.gen(function* () {
            const h = yield* harness;

            yield* h.raw.threadClosed(THREAD, "closed", "2026-12-01T10:00:00Z");
            yield* h.raw.threadReopened(THREAD);
            yield* h.engine.receive(question("q1", "2026-12-01T11:00:00Z"));

            expect((yield* h.store.ticket("k-q1"))?.follows).toEqual([
                { thread: THREAD, own: true },
            ]);
        })
);
