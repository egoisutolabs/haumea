// A Trigger: one immutable event from a Source, and the facts it carries.
import { Schema } from "effect";
import { ActorRef, ChannelRef } from "./refs.ts";

/** How a message addressed the agent: an @mention in a conversation, or a direct (1:1) chat. */
export const Addressed = Schema.Literals(["mention", "direct"]);

export type Addressed = typeof Addressed.Type;

/** The receiving scope of a Trigger: the admission-table row, and whether the Source receives every message there. */
export const ReceivingScope = Schema.Struct({
    row: Schema.String,
    observed: Schema.Boolean,
});

export type ReceivingScope = typeof ReceivingScope.Type;

/** A person's answer to a pending tool approval, carried by the Trigger that holds it. */
export const ApprovalAnswer = Schema.Struct({
    approvalId: Schema.String,
    verdict: Schema.Literals(["approve", "deny"]),
});

export type ApprovalAnswer = typeof ApprovalAnswer.Type;

/** What an event says about the state it reports. */
export const Signal = Schema.Literals(["recovered", "failing"]);

export type Signal = typeof Signal.Type;

/** One immutable event from a Source. */
export const Trigger = Schema.Struct({
    id: Schema.String,
    source: Schema.String,
    /** The Thread keys the Trigger belongs to; the first one is its primary Thread. */
    threads: Schema.NonEmptyArray(Schema.String),
    actor: ActorRef,
    addressed: Schema.optionalKey(Addressed),
    scope: ReceivingScope,
    text: Schema.String,
    /** Where replies about this Trigger go. */
    channels: Schema.Array(ChannelRef),
    approval: Schema.optionalKey(ApprovalAnswer),
    /**
     * Facts of the provider, such as a pull request number or a build URL. The core never reads them;
     * agents and candidate cards show them.
     */
    meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    /**
     * What the event says about the state it reports, as its Source reads it: a monitor that recovered or a
     * green build (`recovered`), or one that alerts or fails (`failing`). A verifying Ticket waits for one.
     */
    signal: Schema.optionalKey(Signal),
    /** The one rule the Trigger may be accepted under, such as a schedule's run. The judge refuses any other. */
    rule: Schema.optionalKey(Schema.String),
    at: Schema.String,
});

export type Trigger = typeof Trigger.Type;
