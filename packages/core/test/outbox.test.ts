// Tests of the outbox: each Channel message is a receipt and a reply effect, stored with its decision and sent after.
import { describe, expect, it } from "@effect/vitest";
import { Duration, Effect, Layer, Ref } from "effect";
import { TestClock } from "effect/testing";
import { MemoryEffects, runEffects } from "../src/core/effects.ts";
import type { ChannelRef } from "../src/core/models/refs.ts";
import {
    MAX_ATTEMPTS,
    MemoryReceipts,
    OutboxLive,
    REPLY,
    Receipts,
    ReplyDelivery,
} from "../src/core/outbox.ts";
import {
    ChannelError,
    Channels,
    Outbox,
    Store,
    type OutboundMessage,
} from "../src/core/ports.ts";
import { messageParts, previousPartId } from "../src/core/message-parts.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";
import { sourceFacts } from "./support/ports.ts";

const channel: ChannelRef = { source: "ops", address: "c1" };

/** The most characters of one message that the test Source accepts. */
const MAX_CHARS = 200;

const message = (id: string, ticketId?: string): OutboundMessage => {
    const base: OutboundMessage = {
        id,
        channel,
        text: `text of ${id}`,
        purpose: "result",
    };

    // A message of a Ticket keeps its order with the Ticket's other messages.
    if (ticketId !== undefined) return { ...base, ticketId };

    return base;
};

const states = {
    memory: Layer.mergeAll(MemoryStore, MemoryEffects, MemoryReceipts),
    sqlite: sqliteAt(":memory:"),
};

/** Let the dispatcher and its attempts run, as the clock moves on. */
const settle = (duration: Duration.Input) =>
    TestClock.adjust(duration).pipe(
        Effect.andThen(Effect.yieldNow),
        Effect.andThen(Effect.yieldNow)
    );

for (const [name, state] of Object.entries(states)) {
    describe(`outbox on ${name}`, () => {
        /** The outbox on a transport that fails the ids in `failing`, and records what went out. */
        const harness = (dispatch: boolean) =>
            Effect.gen(function* () {
                const failing = yield* Ref.make<ReadonlySet<string>>(new Set());
                const refused = yield* Ref.make<ReadonlySet<string>>(new Set());
                const off = yield* Ref.make(false);
                const out = yield* Ref.make<ReadonlyArray<string>>([]);
                const stored = yield* Layer.build(state);

                const transport = Layer.succeed(Channels, {
                    send: (sent) =>
                        Effect.gen(function* () {
                            // The Source is turned off: nothing is tried.
                            if (yield* Ref.get(off)) {
                                return yield* new ChannelError({
                                    channel: sent.channel,
                                    message: "Source ops is off.",
                                    off: true,
                                });
                            }

                            if ((yield* Ref.get(refused)).has(sent.id)) {
                                return yield* new ChannelError({
                                    channel: sent.channel,
                                    message: "400 bad activity",
                                    rejected: true,
                                });
                            }

                            if ((yield* Ref.get(failing)).has(sent.id)) {
                                return yield* new ChannelError({
                                    channel: sent.channel,
                                    message: "down",
                                });
                            }

                            yield* Ref.update(out, (all) => [...all, sent.id]);
                        }),
                    maxChars: () => MAX_CHARS,
                    listening: () => Effect.succeed(true),
                    notes: ["ops (test)"],
                });

                const context = yield* Layer.build(
                    Layer.mergeAll(OutboxLive, ReplyDelivery.layer).pipe(
                        Layer.provide(transport),
                        Layer.provideMerge(Layer.succeedContext(stored))
                    )
                );

                const start = Effect.gen(function* () {
                    const handler = yield* ReplyDelivery;

                    yield* runEffects(new Map([[REPLY, handler]])).pipe(
                        Effect.forkScoped
                    );
                }).pipe(Effect.provideContext(context));

                if (dispatch) yield* start;

                const services = yield* Effect.all({
                    channels: Outbox,
                    receipts: Receipts,
                    store: Store,
                }).pipe(Effect.provideContext(context));

                return { ...services, failing, refused, off, out, start };
            });

        it.effect(
            "sends a message one time, whatever the number of sends",
            () =>
                Effect.gen(function* () {
                    const { channels, out } = yield* harness(true);

                    yield* channels.send(message("m1"));
                    yield* channels.send(message("m1"));
                    yield* settle("10 millis");
                    yield* settle("5 minutes");

                    expect(yield* Ref.get(out)).toEqual(["m1"]);
                })
        );

        it.effect(
            "sends a text that is longer than its Source accepts as parts, in order, and one time",
            () =>
                Effect.gen(function* () {
                    const { channels, out, receipts } = yield* harness(true);

                    const long: OutboundMessage = {
                        ...message("long", "k-1"),
                        text: [
                            "The checkout errors began with the 14:02 deploy.",
                            "x".repeat(150),
                            "**Evidence**",
                            "[1] `get_monitor`: `state: Alert`",
                        ].join("\n\n"),
                    };

                    yield* channels.send(long);
                    yield* channels.send(long);
                    yield* settle("10 millis");
                    yield* settle("5 minutes");

                    expect(yield* Ref.get(out)).toEqual([
                        "long",
                        "long:part:2",
                    ]);

                    const first = (yield* receipts.get("long"))?.message.text;
                    const last = (yield* receipts.get("long:part:2"))?.message;

                    expect(first?.length).toBeLessThanOrEqual(MAX_CHARS);
                    expect(first).toContain("(part 1 of 2)");
                    // The evidence at the end is not lost: it is in the last part, for the same Ticket.
                    expect(last?.text).toContain("[1] `get_monitor`");
                    expect(last?.text).toContain("(part 2 of 2)");
                    expect(last?.ticketId).toBe("k-1");

                    // A cut message of no Ticket (an Eval's own answer) keeps the order of its parts too.
                    yield* channels.send({
                        ...message("plain"),
                        text: `${"word ".repeat(120)}end`,
                    });
                    yield* settle("10 millis");
                    yield* settle("5 minutes");
                    expect((yield* Ref.get(out)).slice(2)).toEqual([
                        "plain",
                        "plain:part:2",
                        "plain:part:3",
                        "plain:part:4",
                    ]);

                    // An approval card is never cut.
                    yield* channels.send({
                        ...long,
                        id: "card",
                        purpose: "approval",
                    });
                    expect(
                        (yield* receipts.get("card:part:2"))?.message
                    ).toBeUndefined();
                })
        );

        it.effect("sends a failed message again, with backoff", () =>
            Effect.gen(function* () {
                const { channels, failing, out, receipts } =
                    yield* harness(true);

                yield* Ref.set(failing, new Set(["m1"]));
                yield* channels.send(message("m1"));
                yield* settle("10 millis");
                expect((yield* receipts.get("m1"))?.attempts).toBe(1);

                yield* Ref.set(failing, new Set());
                yield* settle("3 seconds");
                expect(yield* Ref.get(out)).toEqual([]);

                yield* settle("3 seconds");
                expect(yield* Ref.get(out)).toEqual(["m1"]);
                expect((yield* receipts.get("m1"))?.state).toBe("delivered");
            })
        );

        it.effect(
            "sends a message that a stopped process stored, after the restart",
            () =>
                Effect.gen(function* () {
                    const { channels, out, start } = yield* harness(false);

                    // The process stored the message, then stopped before any attempt.
                    yield* channels.send(message("m1"));
                    yield* start;
                    yield* settle("10 millis");

                    expect(yield* Ref.get(out)).toEqual(["m1"]);
                })
        );

        it.effect(
            "keeps the order of a Ticket's messages to one conversation",
            () =>
                Effect.gen(function* () {
                    const { channels, failing, out } = yield* harness(true);

                    yield* Ref.set(failing, new Set(["ack"]));
                    yield* channels.send(message("ack", "k-1"));
                    yield* channels.send(message("result", "k-1"));
                    yield* channels.send(message("other", "k-2"));
                    yield* settle("10 millis");
                    yield* settle("3 seconds");

                    // The result waits for the acknowledgement; another Ticket's message does not.
                    expect(yield* Ref.get(out)).toEqual(["other"]);

                    yield* Ref.set(failing, new Set());
                    yield* settle("10 seconds");
                    yield* settle("10 seconds");

                    expect(yield* Ref.get(out)).toEqual([
                        "other",
                        "ack",
                        "result",
                    ]);
                })
        );

        it.effect(
            "parks a refused message, which no longer holds back the later ones",
            () =>
                Effect.gen(function* () {
                    const { channels, refused, out, receipts } =
                        yield* harness(true);

                    yield* Ref.set(refused, new Set(["bad"]));
                    yield* channels.send(message("bad", "k-1"));
                    yield* channels.send(message("next", "k-1"));
                    yield* settle("10 millis");
                    yield* settle("10 seconds");

                    expect(yield* Ref.get(out)).toEqual(["next"]);
                    expect((yield* receipts.get("bad"))?.state).toBe("parked");
                })
        );

        // The test clock walks through every poll of some six hours, which is seconds of work for the processor.
        // On a busy machine that passes the default limit of five seconds, so this test has its own.
        it.effect(
            "holds a message while its Source is off, however long, and sends it when the Source is back",
            () =>
                Effect.gen(function* () {
                    const { channels, off, out, receipts } =
                        yield* harness(true);

                    yield* Ref.set(off, true);
                    yield* channels.send(message("m1"));

                    // More waits than a failing message gets attempts.
                    for (let index = 0; index <= MAX_ATTEMPTS + 3; index++)
                        yield* settle("11 minutes");

                    expect((yield* receipts.get("m1"))?.state).toBe("pending");
                    expect((yield* receipts.get("m1"))?.attempts ?? 0).toBe(0);

                    yield* Ref.set(off, false);
                    yield* settle("11 minutes");
                    expect(yield* Ref.get(out)).toEqual(["m1"]);
                }),
            30_000
        );

        it.effect(
            "gives a message up after the last attempt",
            () =>
                Effect.gen(function* () {
                    const { channels, failing, out, receipts } =
                        yield* harness(true);

                    yield* Ref.set(failing, new Set(["m1"]));
                    yield* channels.send(message("m1"));

                    for (let index = 0; index <= MAX_ATTEMPTS; index++)
                        yield* settle("11 minutes");

                    yield* Ref.set(failing, new Set());
                    yield* settle("11 minutes");

                    expect(yield* Ref.get(out)).toEqual([]);
                    expect((yield* receipts.get("m1"))?.state).toBe(
                        "abandoned"
                    );
                }),
            30_000
        );
    });
}

describe("outbox in a transaction on SQLite", () => {
    it.effect("a message commits and rolls back with its decision", () =>
        Effect.gen(function* () {
            const stored = yield* Layer.build(sqliteAt(":memory:"));

            const context = yield* Layer.build(
                OutboxLive.pipe(
                    Layer.provide(sourceFacts()),
                    Layer.provideMerge(Layer.succeedContext(stored))
                )
            );

            const { channels, receipts, store } = yield* Effect.all({
                channels: Outbox,
                receipts: Receipts,
                store: Store,
            }).pipe(Effect.provideContext(context));

            yield* store
                .transact(
                    channels
                        .send(message("lost"))
                        .pipe(Effect.andThen(Effect.die("crash before commit")))
                )
                .pipe(Effect.exit);

            expect(yield* receipts.get("lost")).toBeUndefined();
        })
    );
});

describe("message parts", () => {
    it("leaves a text that fits as it is", () => {
        expect(messageParts("short", 100)).toEqual(["short"]);
    });

    it("names the part before a part, and none before a first part", () => {
        expect(previousPartId("m:part:3")).toBe("m:part:2");
        expect(previousPartId("m:part:2")).toBe("m");
        expect(previousPartId("m")).toBeUndefined();
    });

    it("keeps every word, in order, within the limit, also when there is no place to cut", () => {
        const words = Array.from({ length: 300 }, (_, index) => `w${index}`);
        const parts = messageParts(words.join(" "), 120);

        expect(parts.every((part) => part.length <= 120)).toBe(true);
        expect(
            parts
                .map((part) => part.replace(/\n\n\(part \d+ of \d+\)$/, ""))
                .join(" ")
        ).toBe(words.join(" "));
        expect(
            messageParts("y".repeat(500), 120).every(
                (part) => part.length <= 120
            )
        ).toBe(true);
    });

    it("closes a code block that a cut divides, and opens it again in the next part", () => {
        const parts = messageParts(
            `Log:\n\n\`\`\`\n${"line of log\n".repeat(30)}\`\`\`\n\nDone.`,
            200
        );

        expect(parts.length).toBeGreaterThan(1);

        for (const part of parts) {
            expect(part.length).toBeLessThanOrEqual(200);
            expect((part.split("```").length - 1) % 2).toBe(0);
        }
    });
});
