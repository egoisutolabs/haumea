// The Store port: durable state, and the current Policy.
import { Context, type Effect } from "effect";
import type { Decision } from "../models/decision.ts";
import type { Disposition } from "../models/disposition.ts";
import type { Thread } from "../models/thread.ts";
import type { Ticket } from "../models/ticket.ts";
import type { Trigger } from "../models/trigger.ts";
import type { PolicyConfig } from "../policy/config.ts";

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
