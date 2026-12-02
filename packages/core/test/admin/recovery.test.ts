// Owns checks of Recovery in the dashboard: what each piece of queued work is for, when it tries next, and a
// person's retry of one item.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import {
    plainCause,
    recoveryRoutes,
    ticketOfEffect,
} from "../../src/admin/recovery.ts";
import { EffectQueue, MemoryEffects, PARKED } from "../../src/core/effects.ts";
import { MemoryReceipts, REPLY } from "../../src/core/outbox.ts";
import { Store } from "../../src/core/ports.ts";
import { Receipts } from "../../src/core/receipts.ts";
import { MemoryStore } from "../../src/store/memory.ts";
import { PORT, served } from "../support/admin-routes.ts";

const setup = Effect.gen(function* () {
    const context = yield* Layer.build(
        Layer.mergeAll(MemoryEffects, MemoryReceipts, MemoryStore)
    );

    const call = yield* served(recoveryRoutes(PORT), context);

    return {
        call,
        effects: yield* Effect.provideContext(EffectQueue, context),
        receipts: yield* Effect.provideContext(Receipts, context),
        store: yield* Effect.provideContext(Store, context),
    };
});

const listed = (kind: string, key: string, payload = "") => ({
    kind,
    key,
    payload,
    seq: 1,
    generation: 0,
    attempts: 0,
    due: 0,
    error: "",
});

describe("Recovery in the dashboard", () => {
    it("reads the Ticket of queued work from the work's own record", () => {
        expect(
            ticketOfEffect(
                listed(
                    "launch",
                    "a1",
                    JSON.stringify({ ticketId: "k-m1", assignmentId: "a1" })
                )
            )
        ).toBe("k-m1");
        expect(ticketOfEffect(listed("notice", "k-ci:build-13:report2"))).toBe(
            "k-ci:build-13"
        );
        // A payload that does not decode, and a kind with no Ticket in its record, name none.
        expect(ticketOfEffect(listed("launch", "a1", "{"))).toBeUndefined();
        expect(ticketOfEffect(listed("poll", "w1:1"))).toBeUndefined();
    });

    it.effect(
        "shows a failing message with its text, its Ticket, its error and the time of the next try",
        () =>
            Effect.gen(function* () {
                const { call, effects, receipts } = yield* setup;

                yield* receipts.put({
                    id: "m1",
                    channel: { source: "ci", address: "build-13" },
                    text: "Build 13 failed in the cart test",
                    purpose: "result",
                    ticketId: "k-ci:build-13",
                });
                yield* effects.enqueue(REPLY, "m1", "");
                yield* effects.enqueue("poll", "w1:5", "");

                const [reply] = yield* effects.rows(REPLY, 1);

                if (reply === undefined) throw new Error("no reply effect");

                yield* receipts.failed("m1", "HTTP 503");
                yield* effects.reschedule(reply, 1_042_000, "HTTP 503");

                const { body } = yield* call("/api/recovery");

                expect(body["now"]).toBeTypeOf("number");
                expect(body["queued"]).toMatchObject([
                    {
                        kind: "reply",
                        key: "m1",
                        state: "pending",
                        attempts: 1,
                        due: 1_042_000,
                        error: "HTTP 503",
                        ticketId: "k-ci:build-13",
                        text: "Build 13 failed in the cart test",
                        to: "ci",
                        canRetry: true,
                    },
                    // Work that waits for its first try runs alone: there is nothing to retry.
                    { kind: "poll", state: "waiting", canRetry: false },
                ]);
                expect(body["messages"]).toMatchObject([
                    {
                        message: { id: "m1" },
                        attempts: 1,
                        error: "HTTP 503",
                        due: 1_042_000,
                        canRetry: true,
                    },
                ]);
                // The message and the queued work that sends it are one item: one row, counted one time,
                // with where it goes, the cause in words and the raw error beside it.
                expect(body["items"]).toMatchObject([
                    {
                        id: "reply:m1",
                        kind: "message",
                        state: "pending",
                        attempts: 1,
                        due: 1_042_000,
                        to: { source: "ci", address: "build-13" },
                        cause: "The destination answered with an error (status 503).",
                        error: "HTTP 503",
                        retry: { kind: "reply", key: "m1" },
                    },
                    { id: "poll:w1:5", kind: "poll", state: "waiting" },
                ]);
                expect(body["items"][1].retry).toBeUndefined();
            })
    );

    it("says the cause of a failed try in a person's words, and keeps the raw error apart", () => {
        expect(plainCause("TypeError: fetch failed")).toBe(
            "The destination did not answer: the connection failed. Check that it runs and that its address is right."
        );
        expect(plainCause("Error: Pager replied 502.")).toBe(
            "The destination answered with an error (status 502)."
        );
        expect(plainCause("request timed out")).toBe(
            "The destination did not answer in time."
        );
        expect(plainCause("boom")).toBe("The try failed.");
        expect(plainCause("")).toBe("");
    });

    it.live(
        "says what came of a retry: the item ran, or it failed one more time",
        () =>
            Effect.gen(function* () {
                const { call, effects } = yield* setup;

                yield* effects.enqueue("notice", "k-1:report1", "one");

                const [row] = yield* effects.rows("notice", 1);

                if (row === undefined) throw new Error("no effect");

                yield* effects.reschedule(row, PARKED, "refused");

                // The runner of this test: it takes the item the retry made due, and fails it again.
                const retried = yield* Effect.all(
                    [
                        call(
                            "/api/effect/retry?kind=notice&key=k-1%3Areport1&wait=3000",
                            "POST"
                        ),
                        Effect.gen(function* () {
                            yield* Effect.sleep("200 millis");

                            const [due] = yield* effects.rows("notice", 1);

                            if (due !== undefined)
                                yield* effects.reschedule(
                                    due,
                                    9_999_999_999_999,
                                    "TypeError: fetch failed"
                                );
                        }),
                    ],
                    { concurrency: 2 }
                );

                expect(retried[0].body).toMatchObject({
                    done: true,
                    result: "failed",
                    cause: /did not answer: the connection failed/,
                    error: "TypeError: fetch failed",
                });

                const [again] = yield* effects.rows("notice", 1);

                if (again !== undefined) yield* effects.complete(again);

                // Gone from the queue: it ran.
                yield* effects.enqueue("notice", "k-2:report1", "two");

                const [second] = yield* effects.rows("notice", 1);

                if (second === undefined) throw new Error("no effect");

                yield* effects.reschedule(second, PARKED, "refused");

                const ran = yield* Effect.all(
                    [
                        call(
                            "/api/effect/retry?kind=notice&key=k-2%3Areport1&wait=3000",
                            "POST"
                        ),
                        Effect.gen(function* () {
                            yield* Effect.sleep("200 millis");

                            const [due] = yield* effects.rows("notice", 1);

                            if (due !== undefined) yield* effects.complete(due);
                        }),
                    ],
                    { concurrency: 2 }
                );

                expect(ran[0].body).toEqual({ done: true, result: "ran" });
            })
    );

    it.effect("runs one paused item again and leaves the other paused", () =>
        Effect.gen(function* () {
            const { call, effects } = yield* setup;

            yield* effects.enqueue("notice", "k-1:report1", "one");
            yield* effects.enqueue("notice", "k-2:report1", "two");

            for (const row of yield* effects.rows("notice", 5))
                yield* effects.reschedule(row, PARKED, "refused");

            const paused = (yield* call("/api/recovery")).body["queued"];

            // A paused item has no time of a next try.
            expect(paused[0]).toMatchObject({ state: "parked" });
            expect(paused[0].due).toBeUndefined();

            const retried = yield* call(
                "/api/effect/retry?kind=notice&key=k-1%3Areport1&wait=0",
                "POST"
            );

            // No runner works in this test: the answer says that the try still runs.
            expect(retried.body).toEqual({ done: true, result: "running" });
            expect(yield* effects.parked("notice")).toEqual(["k-2:report1"]);
            // The failed tries stay counted, as with the retry of all paused work.
            expect((yield* effects.rows("notice", 5))[0]).toMatchObject({
                key: "k-1:report1",
                attempts: 1,
            });
        })
    );

    it.effect("refuses to retry what is not queued or did not fail", () =>
        Effect.gen(function* () {
            const { call, effects } = yield* setup;

            yield* effects.enqueue("poll", "w1:5", "");

            expect(
                (yield* call("/api/effect/retry?kind=poll&key=w1%3A5", "POST"))
                    .body
            ).toMatchObject({ done: false, why: /runs by itself/ });
            expect(
                (yield* call("/api/effect/retry?kind=poll&key=gone", "POST"))
                    .body
            ).toMatchObject({ done: false, why: /no longer queued/ });
            // An action without the marker of the dashboard's own page is refused before it reads anything.
            expect(
                (yield* call("/api/effect/retry?kind=poll&key=w1%3A5")).status
            ).toBe(404);
        })
    );
});
