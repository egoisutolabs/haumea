// The loop hooks of a session: the host's part of each turn of the agent loop. A call is authorized against the
// stored Ticket, run and journaled; a message goes to the Journal; a long history is compacted.
import { Clock, Effect, type Context } from "effect";
import { compactByTokens } from "../agent/compaction.ts";
import type { Journal } from "../agent/journal.ts";
import type { LoopHooks } from "../agent/loop.ts";
import { current, isLive } from "../core/lifecycle/assignment.ts";
import type { Store } from "../core/ports.ts";
import { withModel, type Llm } from "../llm.ts";
import type { EngineCalls } from "./engine-calls.ts";
import { authorize, type GuardServices } from "./guard.ts";
import { isHostTool } from "./host-tool.ts";
import type { ExecutorSettings } from "./runtime.ts";
import type { Session, Sessions } from "./session.ts";
import type { WorkerSlots } from "./slots.ts";
import { toolRunner } from "./tool-run.ts";

/** The hooks of a session. A call that the guard allowed runs in `tool-run.ts`. */
export const hooksOf = (deps: {
    readonly sessions: Sessions;
    readonly store: Store["Service"];
    readonly journal: Journal["Service"];
    readonly llm: Llm["Service"];
    readonly slots: WorkerSlots;
    readonly config: ExecutorSettings["Service"];
    readonly services: Context.Context<GuardServices>;
    readonly calls: EngineCalls["Service"];
}) => {
    const { sessions, store, journal, llm, slots, config, services } = deps;
    const runTool = toolRunner(deps);

    const progress = (session: Session) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
            session.lastProgressAt = now;
        });

    // The session runs the stored Ticket's current Assignment, and the Ticket is open.
    const owns = (session: Session) =>
        Effect.gen(function* () {
            if (sessions.get(session.ticket.id) !== session) return false;

            return isLive(
                current(
                    yield* store.ticket(session.ticket.id),
                    session.assignmentId,
                    "live"
                )
            );
        });

    return (session: Session): LoopHooks => ({
        beforeToolCall: (call, tool) =>
            isHostTool(tool.name)
                ? // A host tool changes the Ticket's own records (a schedule, a watch, a Thread, a Lesson): a run
                  // that a stop or a new Assignment replaced makes no such change. The Engine's commands check
                  // the stored Ticket again in their own transaction.
                  Effect.map(owns(session), (own) =>
                      own
                          ? { allowed: true, reason: "host tool" }
                          : {
                                allowed: false,
                                reason: "This run no longer owns the Ticket.",
                            }
                  )
                : Effect.gen(function* () {
                      // The host authorizes against the stored Ticket: a committed stop or a replacement
                      // Assignment blocks every new action of this run.
                      if (!(yield* owns(session)))
                          return {
                              allowed: false,
                              reason: "This run no longer owns the Ticket.",
                          };

                      // A call that waits for a person gives its worker slot to other Tickets meanwhile.
                      const verdict = yield* authorize(
                          session.ticket,
                          call.id,
                          tool.name,
                          call.args,
                          (wait) => slots.outside(session, wait)
                      ).pipe(Effect.provide(services));

                      // A stop or a replacement can come while a call waits for its Approval.
                      if (verdict.allowed && !(yield* owns(session)))
                          return {
                              allowed: false,
                              reason: "This run no longer owns the Ticket.",
                          };

                      if (verdict.allowed && verdict.approvalId !== undefined)
                          session.approved.set(call.id, verdict.approvalId);

                      return verdict;
                  }),
        runTool: (call, tool) =>
            Effect.gen(function* () {
                session.tool = {
                    name: tool.name,
                    since: yield* Clock.currentTimeMillis,
                };

                return yield* runTool(session, call, tool);
            }).pipe(
                Effect.ensuring(
                    Effect.sync(() => {
                        session.tool = undefined;
                    }).pipe(Effect.andThen(progress(session)))
                )
            ),
        // The Inputs that a message carries are taken in the same write as the message.
        onMessage: (message, inputIds) =>
            journal
                .append(session.ticket.id, message, inputIds)
                .pipe(Effect.andThen(progress(session))),
        // A long history becomes a summary and its newest part; the Journal keeps the raw messages.
        compact: (history, tokens) =>
            compactByTokens(history, tokens, config).pipe(
                withModel(llm.worker),
                Effect.tap((shorter) =>
                    shorter === undefined
                        ? Effect.void
                        : journal.checkpoint(session.ticket.id, shorter).pipe(
                              Effect.andThen(
                                  Effect.logInfo("agent compacted", {
                                      ticket: session.ticket.id,
                                      tokens,
                                      from: history.length,
                                      to: shorter.length,
                                  })
                              )
                          )
                ),
                // A summary that fails changes nothing: the run goes on with the history it has.
                Effect.catch((error) =>
                    Effect.logWarning("compaction failed", {
                        ticket: session.ticket.id,
                        error: error.message.slice(0, 500),
                    }).pipe(Effect.as(undefined))
                )
            ),
    });
};
