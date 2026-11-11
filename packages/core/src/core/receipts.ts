// Receipts: the durable record of the outbound messages, and what became of each.
import { Context, Schema, type Effect } from "effect";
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
