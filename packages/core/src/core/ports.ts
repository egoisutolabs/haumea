// The ports the Engine depends on: the Store and the current Policy, the Channels and the Outbox, the Assessor, and the
// Executor. Adapters (store, Sources, assessor, executor) provide them as Layers.
import { Context, type Effect, Data, Layer } from "effect";
import type { Decision } from "./models/decision.ts";
import type { Disposition, HandBack } from "./models/disposition.ts";
import type { Thread } from "./models/thread.ts";
import type { Ticket } from "./models/ticket.ts";
import type { Trigger } from "./models/trigger.ts";
import type { PolicyConfig } from "./policy/config.ts";
import type { ChannelRef } from "./models/refs.ts";
import type { Strength } from "./models/mandate.ts";
import type { Owed } from "./lifecycle/restart.ts";
import type { Assignment } from "./models/assignment.ts";
import type { Report } from "./models/report.ts";

/** Start at `at`, or strictly after (`at`, `id`) when an id is present. Times are epoch milliseconds. */
export interface ActivityCursor {
    readonly at: number;
    readonly id?: string;
}

/** Which ended Tickets a page holds: each filter that is given must hold. Times are epoch milliseconds. */
export interface EndedFilters {
    /** The Source the work came from (`mandate.basis.source`). */
    readonly source?: string | undefined;
    /** The id of the person or sender who asked (`mandate.actor.id`). */
    readonly actor?: string | undefined;
    /** The Ticket's newest activity is at or after this time. */
    readonly since?: number | undefined;
    /** The Ticket's newest activity is at or before this time. */
    readonly until?: number | undefined;
}

/** Durable state. `transact` runs a unit of work as one transaction. */
export class Store extends Context.Service<
    Store,
    {
        readonly transact: <A, E, R>(
            work: Effect.Effect<A, E, R>
        ) => Effect.Effect<A, E, R>;
        readonly trigger: (id: string) => Effect.Effect<Trigger | undefined>;
        readonly saveTrigger: (trigger: Trigger) => Effect.Effect<void>;
        /**
         * Store a Trigger only when no Trigger with its id is stored. Answers `true` when this call stored it.
         * The check and the write are one step, so two deliveries of one event cannot both claim it.
         */
        readonly claimTrigger: (trigger: Trigger) => Effect.Effect<boolean>;
        readonly thread: (key: string) => Effect.Effect<Thread | undefined>;
        readonly saveThread: (thread: Thread) => Effect.Effect<void>;
        /** The keys of the Threads of one Source (`<source id>:…`), for a Source that lists its own conversations. */
        readonly threadKeys: (
            source: string
        ) => Effect.Effect<ReadonlyArray<string>>;
        /** Threads with Triggers that wait for an Eval, or an Eval that ran when the process stopped. */
        readonly activeThreads: Effect.Effect<ReadonlyArray<Thread>>;
        readonly ticket: (id: string) => Effect.Effect<Ticket | undefined>;
        readonly saveTicket: (ticket: Ticket) => Effect.Effect<void>;
        /** Every Ticket, ended ones too: for a person's overview. The passes of the Engine read `openTickets`. */
        readonly tickets: Effect.Effect<ReadonlyArray<Ticket>>;
        /** The Tickets that have not ended. Their number stays small, however long haumea has run. */
        readonly openTickets: Effect.Effect<ReadonlyArray<Ticket>>;
        /** The newest `limit` Tickets that ended, oldest of them first. */
        readonly recentEnded: (
            limit: number
        ) => Effect.Effect<ReadonlyArray<Ticket>>;
        /**
         * The ended Tickets with a call whose effect nobody checked yet, oldest first. A stop that cut a write
         * leaves such a Ticket: a person must still see it.
         */
        readonly endedUnchecked: Effect.Effect<ReadonlyArray<Ticket>>;
        /** How many Tickets ended. */
        readonly endedCount: Effect.Effect<number>;
        /** The newest `limit` Decisions of every Thread, oldest of them first. */
        readonly recentDecisions: (
            limit: number
        ) => Effect.Effect<ReadonlyArray<Decision>>;
        /** At most `limit` Decisions, ordered by time then id (UTF-8 bytes), after the cursor, at or before `through` when given. */
        readonly decisionsSince: (
            cursor: ActivityCursor,
            limit: number,
            through?: number
        ) => Effect.Effect<ReadonlyArray<Decision>>;
        /** At most `limit` Tickets, ordered by newest Report/end time then id (UTF-8 bytes), at or before `through`. */
        readonly ticketsSince: (
            cursor: ActivityCursor,
            limit: number,
            through?: number
        ) => Effect.Effect<ReadonlyArray<Ticket>>;
        /**
         * At most `limit` ended Tickets, the newest activity first, then by id (UTF-8 bytes): the order of a list
         * a person reads. `before` is the place of the last Ticket of the page before: the page starts strictly
         * after it in that order; without an id, at its time. A search pages through the ended work with it, and
         * reads no open Ticket and none outside the filters.
         */
        readonly endedPage: (
            before: ActivityCursor | undefined,
            limit: number,
            filters?: EndedFilters
        ) => Effect.Effect<ReadonlyArray<Ticket>>;
        /** The ids of the Tickets that ended before `at` (an ISO time): what the retention pass may clear. */
        readonly endedBefore: (
            at: string
        ) => Effect.Effect<ReadonlyArray<string>>;
        /** What became of a person's message that reached Tickets. */
        readonly disposition: (
            triggerId: string
        ) => Effect.Effect<Disposition | undefined>;
        readonly saveDisposition: (
            disposition: Disposition
        ) => Effect.Effect<void>;
        readonly saveDecision: (decision: Decision) => Effect.Effect<void>;
        readonly decisions: (
            threadKey: string
        ) => Effect.Effect<ReadonlyArray<Decision>>;
    }
>()("haumea/Store") {}

/** The current Policy. A change of version must reach live Tickets as an Input. */
export class PolicySource extends Context.Service<
    PolicySource,
    { readonly current: Effect.Effect<PolicyConfig> }
>()("haumea/PolicySource") {}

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
     * For `approval`: the tool the call would run and its arguments in a few words (`service=checkout`), for a
     * Source that draws its own card. `text` says the same in one sentence. A message stored before this was
     * recorded has none.
     */
    readonly approval?: { readonly tool: string; readonly summary: string };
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
        /**
         * The Engine cut an assessment that did not finish in time. An assessor that asks a model says so where
         * the health of that model is kept. An assessor without it has nothing to tell.
         */
        readonly expired?: Effect.Effect<void>;
    }
>()("haumea/Assessor") {}

/** Context for a Ticket's Executor: a person's message, a context message, or a host note. */
export interface Input {
    readonly id: string;
    readonly text: string;
    readonly from: string;
    readonly human: boolean;
    /** Set when the message comes from a Thread that the Ticket follows only for context. */
    readonly context?: boolean;
}

/**
 * Runs Assignments (dsh's `Executor` port). The Engine calls it inside its transactions, so each method only queues
 * work, as a durable effect; the work reports back through the Engine's callbacks (`assignmentStarted`,
 * `inputsDelivered`, `report`). Concurrency, sessions and tools are the Executor's own concern.
 */
export class Executor extends Context.Service<
    Executor,
    {
        /** Queue the launch of a pending Assignment. */
        readonly start: (
            ticket: Ticket,
            assignment: Assignment
        ) => Effect.Effect<void>;
        /** Queue the delivery of the Ticket's `undelivered` Inputs to the Assignment, once it runs. */
        readonly deliver: (
            ticket: Ticket,
            assignment: Assignment
        ) => Effect.Effect<void>;
        /** Queue the end of an Assignment's run. Called after the Assignment ended in the domain. */
        readonly stop: (
            ticket: Ticket,
            assignment: Assignment,
            reason: string
        ) => Effect.Effect<void>;
        /** The Inputs of a Ticket that its agent session holds but did not take into a turn yet, by id. */
        readonly unread: (
            ticketId: string
        ) => Effect.Effect<ReadonlyArray<string>>;
        /**
         * What the Executor holds for the Assignment: a launch or a delivery it queued and did not do yet, and the
         * Assignment that a session of this process runs. The self-repair pass reads it.
         */
        readonly holds: (
            ticketId: string,
            assignmentId: string
        ) => Effect.Effect<Owed>;
        /** What the agent of a Ticket does now, when this process runs an Assignment of it. The stall watch reads it. */
        readonly activity: (
            ticketId: string
        ) => Effect.Effect<Activity | undefined>;
    }
>()("haumea/Executor") {}

/** The live state of a Ticket's agent session, as this process sees it. It is not durable. */
export interface Activity {
    readonly assignmentId: string;
    /** True while a run of the agent is active. */
    readonly running: boolean;
    /** When the session last made progress: a message joined its history, or a run started or ended. */
    readonly lastProgressAt: number;
    /** The tool call that runs now, and since when. */
    readonly tool?: { readonly name: string; readonly since: number };
}

/** A Report from an Executor, as the Engine receives it. */
export type ReportInput = Omit<Report, "at">;
