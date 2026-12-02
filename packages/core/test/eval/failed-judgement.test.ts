// A judgement that fails: whatever the way its model call ends, the message gets the Decision "not judged", the
// Thread is free for the messages after it, and a restart does not bring the wait back. On memory and on SQLite
// (`pnpm test:sqlite`).
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { claimed } from "../../src/core/batch.ts";
import { isActive } from "../../src/core/batch.ts";
import { UNAVAILABLE_REPLY } from "../../src/core/engine/eval/judgements.ts";
import type { Trigger } from "../../src/core/models/trigger.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment, AssessorError } from "../../src/core/ports.ts";
import { engineHarness } from "../support/harness.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools: [],
};

const message = (id: string, thread = "teams:c1"): Trigger => ({
    id,
    source: "teams",
    threads: [thread],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: false },
    text: `request ${id}`,
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-06T00:00:00Z",
});

const accept = Assessment.Accept({
    title: "Work",
    scope: "Do the work",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

type Way = "fails" | "dies";

/** The Engine with an assessor that ends each judgement the way `way` holds now, or accepts when it holds nothing. */
const harness = (first: Way | undefined) =>
    Effect.gen(function* () {
        const way = yield* Ref.make<Way | undefined>(first);

        const built = yield* engineHarness(policy, accept, {
            assess: (_candidate, answer) =>
                Effect.flatMap(Ref.get(way), (now) => {
                    if (now === "fails")
                        return Effect.fail(
                            new AssessorError({
                                message: "The model endpoint did not answer.",
                            })
                        );

                    if (now === "dies")
                        return Effect.die(new Error("the adapter broke"));

                    return Effect.succeed(answer);
                }),
        });

        return { ...built, way };
    });

const decisionsOf = (
    store: Effect.Success<ReturnType<typeof harness>>["store"],
    key: string
) =>
    Effect.map(store.decisions(key), (all) =>
        all.map((decision) => [decision.triggerId, decision.kind])
    );

describe("a judgement that fails", () => {
    for (const way of ["fails", "dies"] as const) {
        it.effect(
            `ends as "not judged" when the model call ${way}, and the next message of the Thread is judged`,
            () =>
                Effect.gen(function* () {
                    const {
                        engine,
                        store,
                        sent,
                        way: now,
                    } = yield* harness(way);

                    expect(yield* engine.receive(message("m1"))).toBe(
                        "unavailable"
                    );
                    expect(yield* decisionsOf(store, "teams:c1")).toEqual([
                        ["m1", "unavailable"],
                    ]);
                    // The person who asked is told; the Thread holds no Eval and no queue.
                    expect(
                        (yield* Ref.get(sent)).map((out) => out.text)
                    ).toEqual([UNAVAILABLE_REPLY]);

                    const thread = yield* store.thread("teams:c1");

                    expect(thread === undefined || !isActive(thread)).toBe(
                        true
                    );

                    yield* Ref.set(now, undefined);

                    expect(yield* engine.receive(message("m2"))).toBe(
                        "accepted"
                    );
                    expect(yield* store.ticket("k-m2")).toBeDefined();
                })
        );
    }

    it.effect(
        'ends as "not judged" after a restart that found the judgement cut, and frees the Thread',
        () =>
            Effect.gen(function* () {
                const { engine, store, way } = yield* harness("fails");

                // What a process that stopped during the judgement leaves: the message stored, its batch claimed.
                yield* engine.admit(message("m1"));

                const waiting = yield* store.thread("teams:c1");

                yield* store.saveThread(
                    claimed(
                        waiting ?? {
                            key: "teams:c1",
                            triggerIds: [],
                            members: {},
                            ended: [],
                        }
                    ).thread
                );

                yield* engine.resumeEvals;

                expect(yield* decisionsOf(store, "teams:c1")).toEqual([
                    ["m1", "unavailable"],
                ]);
                expect(yield* store.activeThreads).toEqual([]);

                // A second restart finds nothing to judge again.
                yield* engine.resumeEvals;

                expect(yield* decisionsOf(store, "teams:c1")).toEqual([
                    ["m1", "unavailable"],
                ]);

                yield* Ref.set(way, undefined);

                expect(yield* engine.receive(message("m2"))).toBe("accepted");
            })
    );

    it.effect(
        "judges a batch that an earlier Eval left claimed, with the message that came after it",
        () =>
            Effect.gen(function* () {
                const { engine, store, assessed } = yield* harness(undefined);

                yield* engine.admit(message("m1"));

                const waiting = yield* store.thread("teams:c1");

                if (waiting !== undefined)
                    yield* store.saveThread(claimed(waiting).thread);

                // No restart: the next message of the Thread starts the loop, which finds the claimed batch.
                yield* engine.receive(message("m2"));

                expect(
                    (yield* Ref.get(assessed)).flatMap((candidate) =>
                        candidate.batch.map((trigger) => trigger.id)
                    )
                ).toEqual(["m1", "m2"]);
                expect(yield* store.activeThreads).toEqual([]);
            })
    );
});
