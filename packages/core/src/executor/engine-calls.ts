// The calls of a Ticket's agent to the Engine: its Reports and its Thread changes. The Engine is the production
// adapter; tests record the calls instead.
import { Context, Effect, Layer } from "effect";
import {
    Engine,
    type EngineForExecutor,
    type ReportOutcome,
} from "../core/engine.ts";
import type { WatchSpec } from "../core/models/watch.ts";
import type { ReportInput } from "../core/ports.ts";

/** What the host tools ask of the Engine. Each call returns after the Engine committed its answer. */
export class EngineCalls extends Context.Service<
    EngineCalls,
    {
        /** Store a Report of the Assignment. `stale` when the run no longer owns the Ticket. */
        readonly report: (
            ticketId: string,
            assignmentId: string,
            report: ReportInput
        ) => Effect.Effect<ReportOutcome>;
        /** Route a message of the Ticket again. */
        readonly handback: (
            ticketId: string,
            triggerId: string,
            reason: string
        ) => Effect.Effect<boolean>;
        /** Drop a Thread the Ticket was attached to or follows. */
        readonly unrelated: (
            ticketId: string,
            threadKey: string,
            reason: string
        ) => Effect.Effect<boolean>;
        /** Follow a related Thread for context. */
        readonly follow: (
            ticketId: string,
            threadKey: string
        ) => Effect.Effect<boolean>;
        /** Set a watch whose tool was checked as `read`. Answers its id, or why it cannot be set. */
        readonly watch: (
            ticketId: string,
            spec: WatchSpec
        ) => Effect.Effect<
            { readonly id: string } | { readonly refused: string }
        >;
        /** Keep calls whose outcome is unknown on the Ticket, for a person to check (invariant 5). */
        readonly recordUncertain: (
            ticketId: string,
            calls: ReadonlyArray<{
                readonly callId: string;
                readonly tool: string;
            }>
        ) => Effect.Effect<void>;
        /** Close an uncertain entry after the host journals a confirmed reconciliation. */
        readonly checkUncertain: (
            ticketId: string,
            callId: string
        ) => Effect.Effect<boolean>;
        /**
         * Run a host tool's write only while the run's Assignment is the Ticket's live one, the check and the
         * write in one transaction; else answer `stale`.
         */
        readonly owned: <A>(
            ticketId: string,
            assignmentId: string,
            stale: A,
            work: Effect.Effect<A>
        ) => Effect.Effect<A>;
        /** Cancel a watch of the Ticket. */
        readonly cancelWatch: (
            ticketId: string,
            watchId: string
        ) => Effect.Effect<boolean>;
    }
>()("haumea/EngineCalls") {
    /**
     * The Engine itself. A call is not interrupted once it started: a halt of the agent's run does not cut an
     * Engine command in its transaction.
     */
    static readonly fromEngine = Layer.effect(
        EngineCalls,
        Effect.map(Engine, (engine: EngineForExecutor) => ({
            report: (ticketId, assignmentId, report) =>
                Effect.uninterruptible(
                    engine.report(ticketId, assignmentId, report)
                ),
            handback: (ticketId, triggerId, reason) =>
                Effect.uninterruptible(
                    engine.handback(ticketId, triggerId, reason)
                ),
            unrelated: (ticketId, threadKey, reason) =>
                Effect.uninterruptible(
                    engine.unrelated(ticketId, threadKey, reason)
                ),
            follow: (ticketId, threadKey) =>
                Effect.uninterruptible(engine.follow(ticketId, threadKey)),
            watch: (ticketId, spec) =>
                Effect.uninterruptible(engine.watch(ticketId, spec)),
            cancelWatch: (ticketId, watchId) =>
                Effect.uninterruptible(engine.cancelWatch(ticketId, watchId)),
            recordUncertain: (ticketId, calls) =>
                Effect.uninterruptible(engine.recordUncertain(ticketId, calls)),
            checkUncertain: (ticketId, callId) =>
                Effect.uninterruptible(engine.checkUncertain(ticketId, callId)),
            owned: (ticketId, assignmentId, stale, work) =>
                Effect.uninterruptible(
                    engine.asAssignment(ticketId, assignmentId, stale, work)
                ),
        }))
    );
}
