// The agent runtime as its callers see it: the service the execution effects drive, and the Executors' settings.
// `agent.ts` builds it.
import { Context, type Effect } from "effect";
import type { Assignment } from "../core/models/assignment.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { Input } from "../core/ports.ts";
import type { CodeSettings } from "./code/sandbox.ts";
import type { DelegateSettings } from "./delegate.ts";

/** An external call that a crash cut after its intent: its effect may or may not have happened. */
export interface Uncertain {
    readonly callId: string;
    readonly tool: string;
}

/** The agent runtime, as the execution effects see it (`executor/queued.ts`). */
export class AgentRuntime extends Context.Service<
    AgentRuntime,
    {
        /**
         * Bind the Ticket's session to a launched Assignment: load its transcript and give every tool call in it a
         * result. A session of an earlier Assignment stops first. The run starts when Inputs arrive. Answers the
         * external calls whose outcome the repair could not know.
         */
        readonly launch: (
            ticket: Ticket,
            assignment: Assignment
        ) => Effect.Effect<ReadonlyArray<Uncertain>>;
        /**
         * Put Inputs in the session of the Assignment: a running agent takes them at its next turn boundary, an idle
         * one starts a run. `onceQueued` runs once they are in the session's Journal inbox, before the agent can
         * take them, so a Report of theirs never comes before their delivery is recorded. Answers `false` when the
         * session belongs to another Assignment.
         */
        readonly deliver: (
            ticket: Ticket,
            assignmentId: string,
            inputs: ReadonlyArray<Input>,
            onceQueued?: Effect.Effect<void>
        ) => Effect.Effect<boolean>;
        /**
         * Stop the run of an Assignment that ended. Another Assignment's session is not touched. Answers the external
         * calls that the stop cut before their outcome: `record` gets them first, then they get an `interrupted`
         * result, and stay unknown. A stop that comes after a restart, with no session in memory, finds them too.
         */
        readonly halt: (
            ticketId: string,
            assignmentId: string,
            record?: (cut: ReadonlyArray<Uncertain>) => Effect.Effect<void>
        ) => Effect.Effect<ReadonlyArray<Uncertain>>;
    }
>()("haumea/AgentRuntime") {}

/** The settings of the Executors: worker slots, the turn limit of a run, and the system prompt file. */
export class ExecutorSettings extends Context.Service<
    ExecutorSettings,
    {
        readonly maxWorkers: number;
        readonly maxTurns: number;
        /** The most characters of one tool result that an agent's history keeps. */
        readonly maxResultChars: number;
        /** Compact a history when a request would carry more tokens than this. */
        readonly compactAtTokens: number;
        /** How many tokens of the newest messages a compaction keeps. */
        readonly keepTokens: number;
        readonly prompt: string;
        /** The limits of `haumea_code` scripts. */
        readonly code: CodeSettings;
        /** The limits of a `haumea_delegate` helper. */
        readonly delegate: DelegateSettings;
    }
>()("haumea/ExecutorSettings") {}
