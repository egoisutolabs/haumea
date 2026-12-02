// The commands of the Engine: what each one does and answers, and the roles: each caller gets the commands it needs,
// not the whole Engine. The facade (`../engine.ts`) puts them together from the parts.
import type { Effect } from "effect";
import type { Handlers } from "../handlers.ts";
import type { Polled } from "../lifecycle/watches.ts";
import type { Trigger } from "../models/trigger.ts";
import type { WatchSpec } from "../models/watch.ts";
import type { ReportInput } from "../ports.ts";
import type { Admission } from "./intake.ts";
import type { Received } from "./part.ts";
import type { ReportOutcome } from "./reports.ts";

/** Every command of the Engine. Callers take a role below. */
export interface EngineService {
    /**
     * Store a Trigger once and route it, in one transaction: answer an Approval, give it to the Tickets it reaches,
     * or queue it for an Eval. After it, a Source may acknowledge the Trigger.
     */
    readonly admit: (trigger: Trigger) => Effect.Effect<Admission>;
    /** `admit`, then `drain` when the Trigger went to an Eval. */
    readonly receive: (trigger: Trigger) => Effect.Effect<Received>;
    /** Record a Trigger that does not run, such as a schedule's missed run: stored, with an `ignore` Decision. */
    readonly skip: (trigger: Trigger, reason: string) => Effect.Effect<void>;
    /** Run the queued Evals of a Thread, one batch at a time. */
    readonly drain: (threadKey: string) => Effect.Effect<Received>;
    /** After a restart: the restart rule for each open Ticket, then the cut Evals and every queued Thread run. */
    readonly recover: Effect.Effect<void>;
    /** The first part of `recover`: the restart rule alone. It must end before any stored effect runs. */
    readonly restartTickets: Effect.Effect<void>;
    /** The second part of `recover`: the cut Evals and the queued Threads, which can take as long as their models. */
    readonly resumeEvals: Effect.Effect<void>;
    /** The self-repair pass: work that no record owns any more is queued again, at most twice per kind. */
    readonly repair: Effect.Effect<void>;
    /** A person stops a Ticket (dsh `stopTicket`). */
    readonly stop: (ticketId: string, reason: string) => Effect.Effect<void>;
    /** A person tries a `blocked` or `failed` Ticket again under its Mandate (dsh `retryTicket`). */
    readonly retry: (ticketId: string) => Effect.Effect<boolean>;
    /** A person sends a stored Trigger to a fresh Eval (dsh `reevaluate`). */
    readonly reevaluate: (triggerId: string) => Effect.Effect<boolean>;
    /** A person hides an `unavailable` Decision from the overview (dsh `dismiss`). */
    readonly dismiss: (decisionId: string) => Effect.Effect<boolean>;
    /** A person takes every Ticket off a Thread (dsh `unsubscribe`). */
    readonly unsubscribe: (threadKey: string) => Effect.Effect<boolean>;
    /** The Policy changed: open Tickets accepted under another version get a note (dsh `policyChanged`). */
    readonly policyChanged: (from: string, to: string) => Effect.Effect<void>;
    /** A person asks a waiting worker where the work stands (dsh `requestStatus`). */
    readonly requestStatus: (ticketId: string) => Effect.Effect<boolean>;
    /** A person gives an open Ticket a fact as a note (dsh `note`). */
    readonly note: (ticketId: string, text: string) => Effect.Effect<boolean>;
    /**
     * Record a Report of an Assignment. Only the current Assignment of an open Ticket reports; any other gets
     * `stale`. The Report speaks in the Ticket's Channels when a person can use it, in the same transaction.
     */
    readonly report: (
        ticketId: string,
        assignmentId: string,
        report: ReportInput
    ) => Effect.Effect<ReportOutcome>;
    /** The Executor launched an Assignment: it runs, and gets the Inputs that wait. */
    readonly assignmentStarted: (
        ticketId: string,
        assignmentId: string
    ) => Effect.Effect<void>;
    /** The Executor's session of an Assignment holds these Inputs now. */
    readonly inputsDelivered: (
        ticketId: string,
        assignmentId: string,
        inputIds: ReadonlyArray<string>
    ) => Effect.Effect<void>;
    /**
     * Run `work` only while `assignmentId` is the Ticket's live Assignment, with the check and the work in one
     * transaction; else answer `stale` and change nothing. A host tool of the agent writes through this, so a run
     * that a stop or a new Assignment replaced cannot write after the stop committed (invariant 4).
     */
    readonly asAssignment: <A>(
        ticketId: string,
        assignmentId: string,
        stale: A,
        work: Effect.Effect<A>
    ) => Effect.Effect<A>;
    /** External calls a crash or a stop cut before their outcome: they stay on the Ticket for a person. */
    readonly recordUncertain: (
        ticketId: string,
        calls: ReadonlyArray<{ readonly callId: string; readonly tool: string }>
    ) => Effect.Effect<void>;
    /**
     * A call with an unknown outcome is settled. With `found`, a person checked the system: the call took effect
     * (`done`), it did not (`not done`), or they do not say (`checked`); the agent of an open Ticket is told.
     * Without `found`, the tool's own lookup answered. The call no longer asks for attention and no longer holds
     * back its tool; its record stays on the Ticket. Answers `false` when no such unsettled call is there.
     */
    readonly checkUncertain: (
        ticketId: string,
        callId: string,
        found?: "done" | "not done" | "checked"
    ) => Effect.Effect<boolean>;
    /** A Ticket hands back a message it owns. Answers `true` when the message went to a fresh Eval. */
    readonly handback: (
        ticketId: string,
        triggerId: string,
        reason: string
    ) => Effect.Effect<boolean>;
    /** A Ticket follows a related Thread for context only. Answers `false` for an ended Ticket or a Thread it has. */
    readonly follow: (
        ticketId: string,
        threadKey: string
    ) => Effect.Effect<boolean>;
    /** A Ticket drops a Thread it was attached to or follows, and hands back its messages there. */
    readonly unrelated: (
        ticketId: string,
        threadKey: string,
        reason: string
    ) => Effect.Effect<boolean>;
    /** A Ticket sets a watch (its tool's tier was checked as `read`). Answers its id, or why it cannot be set. */
    readonly watch: (
        ticketId: string,
        spec: WatchSpec
    ) => Effect.Effect<{ readonly id: string } | { readonly refused: string }>;
    /** A Ticket cancels one of its watches. Answers `false` for a watch it does not have. */
    readonly cancelWatch: (
        ticketId: string,
        watchId: string
    ) => Effect.Effect<boolean>;
    /** A poll of a watch answered: poll again, or end the watch with an Input to the Ticket. */
    readonly watchPolled: (
        ticketId: string,
        watchId: string,
        result: Polled
    ) => Effect.Effect<void>;
    /** A Source binds a Thread to an open Ticket, such as its pull request, `own` when the Ticket opened it (dsh `bindThread`). */
    readonly bindThread: (
        ticketId: string,
        threadKey: string,
        own: boolean
    ) => Effect.Effect<boolean>;
    /** A Source says a closed Thread is open again: the Thread forgets its close, so no later Ticket takes it. */
    readonly threadReopened: (threadKey: string) => Effect.Effect<void>;
    /** A Source says a Thread closed (merged or closed) at `at`; a Ticket done with its Threads ends (dsh `threadClosed`). */
    readonly threadClosed: (
        threadKey: string,
        outcome: "merged" | "closed",
        at: string
    ) => Effect.Effect<void>;
    /** The handlers of the Engine's own timers (acknowledge, verify), for the runtime's handler set. */
    readonly handlers: Handlers;
}

/** What a Source, or a schedule, may ask of the Engine. */
export type EngineForSources = Pick<
    EngineService,
    | "admit"
    | "receive"
    | "skip"
    | "bindThread"
    | "threadClosed"
    | "threadReopened"
>;

/** What the runtime drives: recovery, the passes and the Eval pump. */
export type EngineForRuntime = Pick<
    EngineService,
    "restartTickets" | "resumeEvals" | "repair" | "drain" | "policyChanged"
>;

/** What the Executor's effects, polls and the agent's host tools may ask (dsh `EngineForExecutor`). */
export type EngineForExecutor = Pick<
    EngineService,
    | "report"
    | "assignmentStarted"
    | "inputsDelivered"
    | "recordUncertain"
    | "checkUncertain"
    | "asAssignment"
    | "handback"
    | "follow"
    | "unrelated"
    | "watch"
    | "cancelWatch"
    | "watchPolled"
>;

/** What a person may do outside an Eval (dsh `EngineForPeople`, and the main Session's `note` and `requestStatus`). */
export type EngineForPeople = Pick<
    EngineService,
    | "stop"
    | "retry"
    | "reevaluate"
    | "dismiss"
    | "unsubscribe"
    | "policyChanged"
    | "requestStatus"
    | "note"
    | "checkUncertain"
>;
