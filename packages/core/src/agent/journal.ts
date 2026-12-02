// The Journal: the durable record of each Ticket's agent. Transcript, tool-call intents and outcomes, and inbox.
import { Context, type Effect, Layer } from "effect";
import type { Prompt } from "effect/ai";
import type { Input } from "../core/ports.ts";
import { memoryJournal } from "./journal/memory.ts";
import type { ToolArgs, ToolOutput } from "./tool.ts";

/**
 * Whether a tool call may run again after a crash between its intent and its outcome.
 * Only `read`-tier calls are `safe`. Any other call gets an `interrupted` result instead.
 */
export type Replay = "safe" | "unsafe";

/** The intent of one tool call, written before the call runs. */
export interface CallIntent {
    readonly id: string;
    readonly ticketId: string;
    readonly tool: string;
    readonly args: ToolArgs;
    readonly replay: Replay;
    /** For a call that ran after an Approval: its id, so the record shows who authorized the effect. */
    readonly approvalId?: string;
    /** When the call started, in epoch milliseconds: how old a fact read from its result is. */
    readonly at?: number;
}

/**
 * The outcome of one tool call as the Journal keeps it: the result, and when the call ended. With the intent's
 * `at`, it gives how long the call took.
 */
export interface CallOutcome extends ToolOutput {
    /**
     * When the call ended, in epoch milliseconds of the host's Clock. Absent when nobody knows it: a call that a
     * restart or a stop cut gets its outcome from recovery, long after it ended or without having ended. Also
     * absent in a record written before 2026-12-01.
     */
    readonly endedAt?: number;
}

/** An Input that waits in a Ticket's inbox. */
export interface InboxEntry {
    readonly ticketId: string;
    readonly input: Input;
}

/**
 * The durable record of the agents. Each write ends before the agent goes on, so that
 * what a person saw, and what a tool did, is always in the record (commit before show).
 */
export class Journal extends Context.Service<
    Journal,
    {
        /**
         * Append one message to a Ticket's transcript. `takes` are Inputs that the message carries: they are
         * marked as taken in the same write, so an Input is unread until its text is in the transcript.
         */
        readonly append: (
            ticketId: string,
            message: Prompt.Message,
            takes?: ReadonlyArray<string>
        ) => Effect.Effect<void>;
        /** The transcript of a Ticket, in order. */
        readonly transcript: (
            ticketId: string
        ) => Effect.Effect<ReadonlyArray<Prompt.Message>>;
        /**
         * Set the context that `transcript` starts from, such as a summary and the newest messages after a
         * compaction. Messages appended later follow it. The raw messages before it stay in the record.
         */
        readonly checkpoint: (
            ticketId: string,
            messages: ReadonlyArray<Prompt.Message>
        ) => Effect.Effect<void>;
        /** Write the intent of a tool call before the call runs. */
        readonly begin: (intent: CallIntent) => Effect.Effect<void>;
        /** Write the outcome of a tool call: its result, with the time it ended when the writer saw it end. */
        readonly finish: (
            callId: string,
            outcome: CallOutcome
        ) => Effect.Effect<void>;
        /** The outcome of a tool call, when one is written. */
        readonly outcome: (
            callId: string
        ) => Effect.Effect<CallOutcome | undefined>;
        /** The intent of a tool call, when one is written. */
        readonly intent: (
            callId: string
        ) => Effect.Effect<CallIntent | undefined>;
        /** Whether any tool call was recorded for the Ticket, by its agent or by the host (a watch's poll). */
        readonly used: (ticketId: string) => Effect.Effect<boolean>;
        /** The intents of a Ticket that have no outcome: the calls that a crash cut. */
        readonly unfinished: (
            ticketId: string
        ) => Effect.Effect<ReadonlyArray<CallIntent>>;
        /**
         * The calls of one tool that started at `since` or later, of every Ticket, oldest first. A host rule that
         * limits how often something may happen counts them.
         */
        readonly callsOfTool: (
            tool: string,
            since: number
        ) => Effect.Effect<ReadonlyArray<CallIntent>>;
        /** Put an Input in a Ticket's inbox. Answers `false` when the same Input is there already. */
        readonly enqueue: (
            ticketId: string,
            input: Input
        ) => Effect.Effect<boolean>;
        /** The Inputs that no agent took yet, oldest first. */
        readonly inbox: (
            ticketId: string
        ) => Effect.Effect<ReadonlyArray<Input>>;
        /** Every Ticket that has Inputs waiting. */
        readonly waiting: Effect.Effect<ReadonlyArray<string>>;
        /** Mark Inputs as taken into a turn. */
        readonly take: (
            ticketId: string,
            inputIds: ReadonlyArray<string>
        ) => Effect.Effect<void>;
        /**
         * Remove everything the Journal holds of a Ticket: its transcript, its tool calls with their results, and
         * its inbox. Only the retention pass calls it, for a Ticket that ended long ago. Answers whether anything
         * was there.
         */
        readonly clear: (ticketId: string) => Effect.Effect<boolean>;
    }
>()("haumea/Journal") {}

/** A Journal in memory, for tests and local runs. A restart loses it. */
export const MemoryJournal = Layer.effect(Journal, memoryJournal);
