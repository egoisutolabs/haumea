// The Channel ports: a message for a conversation, where the Engine puts it, and the write side of the Sources.
import { Context, Data, Layer, type Effect } from "effect";
import type { ChannelRef } from "../models/refs.ts";
import type { Trigger } from "../models/trigger.ts";

/** A message for a Channel. `id` makes the send idempotent. */
export interface OutboundMessage {
    readonly id: string;
    readonly channel: ChannelRef;
    readonly text: string;
    readonly purpose: "acknowledgement" | "result" | "attention" | "approval";
    /** The Ticket the message is for. A reply to an ignored message has none. */
    readonly ticketId?: string;
    /** For `approval`: the approval the message asks a person to answer. */
    readonly approvalId?: string;
    /**
     * When the outbox stored the message (an ISO time). No send of it is older, so a Source that looks for an
     * earlier send of the same message, after a crash, looks from here.
     */
    readonly storedAt?: string;
}

/** A Channel write that did not go out. */
export class ChannelError extends Data.TaggedError("ChannelError")<{
    readonly channel: ChannelRef;
    readonly message: string;
    /** The Source refused the message itself, such as with HTTP 400: sending it again as it is cannot work. */
    readonly rejected?: boolean;
    /**
     * The Source is turned off, or has no sender now: nothing was tried. The message waits, and the wait does not
     * count as a failed attempt (dsh holds a reply for a Source that is off).
     */
    readonly off?: boolean;
}> {}

/**
 * Where the Engine and its parts put a message for a conversation. It is stored in the caller's transaction and
 * sent after the commit, so it cannot fail here: a Source's failure is the outbox's concern (`packages/core/src/core/outbox.ts`).
 */
export class Outbox extends Context.Service<
    Outbox,
    { readonly send: (message: OutboundMessage) => Effect.Effect<void> }
>()("haumea/Outbox") {}

/** The write side of the Sources (it can fail), and what each Source listens to. Only the outbox sends with it. */
export class Channels extends Context.Service<
    Channels,
    {
        readonly send: (
            message: OutboundMessage
        ) => Effect.Effect<void, ChannelError>;
        /** The most characters of one message that a Source accepts. A longer text goes out in parts. */
        readonly maxChars: (source: string) => number | undefined;
        /** Facts for agents about each running Source, such as the form of its Thread keys. */
        readonly notes: ReadonlyArray<string>;
        /** Whether a Source still listens to a receiving scope. Revalidation reads it. */
        readonly listening: (
            source: string,
            row: string
        ) => Effect.Effect<boolean>;
    }
>()("haumea/Channels") {}

/**
 * Which Thread a Ticket opened on a Trigger owns, such as the pull request a conversation is about (dsh
 * `prepareTicket`, the Source's part). The Engine binds it at accept; `none` binds nothing.
 */
export class Bindings extends Context.Service<
    Bindings,
    { readonly ownThread: (trigger: Trigger) => string | undefined }
>()("haumea/Bindings") {
    static readonly none = Layer.succeed(Bindings, {
        ownThread: () => undefined,
    });
}
