// Receipts in memory.
import { Clock, Effect, Layer, Ref } from "effect";
import type { OutboundMessage } from "./ports.ts";
import { Receipts, type Receipt } from "./receipts.ts";

interface MemoryReceipt extends Receipt {
    readonly seq: number;
    readonly error: string;
}

const sameConversation = (left: OutboundMessage, right: OutboundMessage) =>
    left.ticketId !== undefined &&
    left.ticketId === right.ticketId &&
    left.channel.source === right.channel.source &&
    left.channel.address === right.channel.address;

/** Receipts in memory, for tests and local runs. */
export const MemoryReceipts = Layer.effect(
    Receipts,
    Effect.gen(function* () {
        const receipts = yield* Ref.make<ReadonlyMap<string, MemoryReceipt>>(
            new Map()
        );

        const change = (id: string, patch: Partial<MemoryReceipt>) =>
            Ref.update(receipts, (map) => {
                const entry = map.get(id);

                return entry === undefined
                    ? map
                    : new Map(map).set(id, { ...entry, ...patch });
            });

        return {
            put: (message) =>
                Effect.flatMap(Clock.currentTimeMillis, (at) =>
                    Ref.modify(receipts, (map) =>
                        map.has(message.id)
                            ? [false, map]
                            : [
                                  true,
                                  new Map(map).set(message.id, {
                                      message,
                                      state: "pending",
                                      attempts: 0,
                                      seq: map.size,
                                      error: "",
                                      at,
                                  }),
                              ]
                    )
                ),
            sentTo: (channel) =>
                Effect.map(Ref.get(receipts), (map) =>
                    Array.from(map.values())
                        .filter(
                            (entry) =>
                                entry.message.channel.source ===
                                    channel.source &&
                                entry.message.channel.address ===
                                    channel.address
                        )
                        .sort((left, right) => left.seq - right.seq)
                ),
            get: (id) => Effect.map(Ref.get(receipts), (map) => map.get(id)),
            stuck: Effect.map(Ref.get(receipts), (map) =>
                Array.from(map.values())
                    .filter(
                        (entry) =>
                            entry.state === "parked" ||
                            entry.state === "abandoned" ||
                            (entry.state === "pending" && entry.attempts > 0)
                    )
                    .sort((left, right) => left.seq - right.seq)
            ),
            failed: (id, error) =>
                Ref.modify(receipts, (map) => {
                    const entry = map.get(id);

                    if (entry === undefined) return [0, map];

                    const attempts = entry.attempts + 1;

                    return [
                        attempts,
                        new Map(map).set(id, { ...entry, attempts, error }),
                    ];
                }),
            settle: (id, state, error) =>
                change(id, error === undefined ? { state } : { state, error }),
            behind: (message, failures) =>
                Effect.map(Ref.get(receipts), (map) => {
                    const own = map.get(message.id);

                    return Array.from(map.values()).some(
                        (entry) =>
                            own !== undefined &&
                            entry.seq < own.seq &&
                            entry.state === "pending" &&
                            entry.attempts < failures &&
                            sameConversation(entry.message, message)
                    );
                }),
        };
    })
);
