// The Assessor port: the candidate it receives and the assessment it gives.
import { Context, Data, type Effect } from "effect";
import type { HandBack } from "../models/disposition.ts";
import type { Strength } from "../models/mandate.ts";
import type { Thread } from "../models/thread.ts";
import type { Ticket } from "../models/ticket.ts";
import type { Trigger } from "../models/trigger.ts";
import type { PolicyConfig } from "../policy/config.ts";

/** What the assessor receives: bounded facts, never authority. */
export interface Candidate {
    /** The primary Trigger of the batch: the one that gives the Eval its strength. */
    readonly trigger: Trigger;
    /** Every admitted Trigger of the batch, oldest first, including the primary one. */
    readonly batch: ReadonlyArray<Trigger>;
    readonly thread: Thread;
    readonly strength: Strength;
    /** The Tickets that handed back a message of the batch, with their reasons. */
    readonly handedBack: ReadonlyArray<
        HandBack & { readonly triggerId: string }
    >;
    /** Every Ticket on the Thread, including ended ones, so the assessor can see duplicates. */
    readonly tickets: ReadonlyArray<Ticket>;
    readonly policy: PolicyConfig;
    /** For an inferred Trigger: the only rules it may be accepted under, when the rule filters could tell. */
    readonly rules?: ReadonlyArray<string>;
}

/** The model's judgement of a candidate. The Engine checks it against the Policy again. */
export type Assessment = Data.TaggedEnum<{
    Accept: {
        readonly title: string;
        readonly scope: string;
        readonly rules: ReadonlyArray<string>;
        readonly acknowledgement: string;
        readonly reason: string;
        /**
         * The person's own words that ask for the work. An explicit Ticket rests on them, not on an earlier reply
         * of the agent. The judgement keeps them for an explicit candidate only.
         */
        readonly evidence?: string;
    };
    Stop: { readonly ticketId: string; readonly reason: string };
    /** Route the batch to an existing Ticket, which then decides the messages as follow-ups. */
    Attach: { readonly ticketId: string; readonly reason: string };
    /** No work and no answer. Whether auto mode would have accepted it is the Policy's to judge, not the model's. */
    Ignore: { readonly reason: string };
    /**
     * No work, but a short answer to a person who addressed the agent, such as a greeting back. A reply is not
     * authorization: it opens no Ticket. The Policy's judgement (`packages/core/src/core/policy/judge.ts`) posts it only for an
     * explicit candidate; for any other candidate a `Chat` is an `Ignore`.
     */
    Chat: {
        readonly reason: string;
        readonly reply: string;
    };
}>;

export const Assessment = Data.taggedEnum<Assessment>();

/** An assessment that did not finish, such as a provider failure or a timeout. */
export class AssessorError extends Data.TaggedError("AssessorError")<{
    readonly message: string;
}> {}

/** Semantic judgement of a candidate. It holds no state between candidates. */
export class Assessor extends Context.Service<
    Assessor,
    {
        readonly assess: (
            candidate: Candidate
        ) => Effect.Effect<Assessment, AssessorError>;
    }
>()("haumea/Assessor") {}
