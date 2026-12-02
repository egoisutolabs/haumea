// Receipts: the durable record of the outbound messages, what became of each, and the record in memory.
import { Context, Schema, Effect, Clock, Layer, Ref } from "effect";
import { ChannelRef } from "./models/refs.ts";
import type { OutboundMessage } from "./ports.ts";

/** The stored form of an outbound message. */
export const StoredMessage = Schema.Struct({
    id: Schema.String,
    channel: ChannelRef,
    text: Schema.String,
    purpose: Schema.Literals([
        "acknowledgement",
        "result",
        "attention",
        "approval",
    ]),
    ticketId: Schema.optionalKey(Schema.String),
    approvalId: Schema.optionalKey(Schema.String),
    // Optional: a message stored before the tool and the summary were recorded decodes as it is.
    approval: Schema.optionalKey(
        Schema.Struct({ tool: Schema.String, summary: Schema.String })
    ),
    storedAt: Schema.optionalKey(Schema.String),
});

/** What became of a message: it waits, it went out, the outbox gave it up, or it was withdrawn. */
export type ReceiptState =
    | "pending"
    | "parked"
    | "delivered"
    | "abandoned"
    | "withdrawn";

export interface Receipt {
    readonly message: OutboundMessage;
    readonly state: ReceiptState;
    /** Failed delivery attempts. */
    readonly attempts: number;
    /** When the message was stored, in epoch milliseconds. 0 for a message stored before this was recorded. */
    readonly at: number;
}

/** A message that did not go out, as the operator's dashboard shows it, with its last error. */
export interface StuckReceipt extends Receipt {
    readonly error: string;
}

/** The durable record of outbound messages, by message id. */
export class Receipts extends Context.Service<
    Receipts,
    {
        /** Store a pending receipt. Answers `false` when the id is stored already, whatever its state. */
        readonly put: (message: OutboundMessage) => Effect.Effect<boolean>;
        readonly get: (id: string) => Effect.Effect<Receipt | undefined>;
        /**
         * The messages that a person may need to look at, oldest first: parked, abandoned, or pending after a failed
         * attempt. A message that only waits for its turn is not one.
         */
        readonly stuck: Effect.Effect<ReadonlyArray<StuckReceipt>>;
        /** Every message to one conversation, oldest first: what a Source that shows its own history reads. */
        readonly sentTo: (
            channel: ChannelRef
        ) => Effect.Effect<ReadonlyArray<Receipt>>;
        /** Count one failed attempt, with its error. Answers the failed attempts so far. */
        readonly failed: (id: string, error: string) => Effect.Effect<number>;
        readonly settle: (
            id: string,
            state: Exclude<ReceiptState, "pending">,
            error?: string
        ) => Effect.Effect<void>;
        /**
         * Whether an earlier message of the same Ticket to the same conversation still waits, with fewer than
         * `failures` failed attempts. A later message waits for it, so an acknowledgement goes out before its answer.
         */
        readonly behind: (
            message: OutboundMessage,
            failures: number
        ) => Effect.Effect<boolean>;
    }
>()("haumea/Receipts") {}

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
