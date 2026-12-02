// The loop hooks of a session: the host's part of each turn of the agent loop. A call needs the host's permission
// (`call-permission.ts`), runs and is journaled (`tool/run.ts`); a message goes to the Journal; a long history is
// compacted.
import { Clock, Effect, Result } from "effect";
import type { Prompt } from "effect/ai";
import { compactByTokens } from "../agent/compaction.ts";
import type { Journal } from "../agent/journal.ts";
import type { LoopHooks, ToolCall } from "../agent/loop.ts";
import type { AgentTool } from "../agent/tool.ts";
import { withModel, type Llm } from "../llm.ts";
import {
    callPermission,
    notifyGates,
    type CallPermissionDeps,
} from "./call-permission.ts";
import type { ExecutorSettings } from "./runtime.ts";
import type { Session } from "./session.ts";
import { runToolCall, type ToolRunDeps } from "./tool/run.ts";

/** What the hooks of a session read: what a call's permission and its run read, the model and the settings. */
export type SessionHooksDeps = CallPermissionDeps &
    ToolRunDeps & {
        readonly journal: Journal["Service"];
        readonly llm: Pick<Llm["Service"], "worker">;
        readonly config: ExecutorSettings["Service"];
    };

/** The hooks of one session. */
export const sessionHooks = (
    deps: SessionHooksDeps,
    session: Session
): LoopHooks => ({
    beforeToolCall: (call, tool) => callPermission(deps, session, call, tool),
    runTool: (call, tool) => runShownCall(deps, session, call, tool),
    // The Inputs that a message carries are taken in the same write as the message.
    onMessage: (message, inputIds) =>
        Effect.gen(function* () {
            yield* deps.journal.append(session.ticket.id, message, inputIds);
            yield* markProgress(session);
        }),
    compact: (history, tokens) => compact(deps, session, history, tokens),
    // A call of an earlier turn keeps its record in the Journal after a compaction took it out of the history.
    callIdTaken: (id) =>
        Effect.map(
            deps.journal.intent(session.ticket.id, id),
            (intent) => intent !== undefined
        ),
});

/** The stall watch reads when the session last made progress. */
const markProgress = (session: Session) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
        session.lastProgressAt = now;
    });

/** Run an allowed call. While it runs, the session shows which tool it waits for. */
const runShownCall = (
    deps: SessionHooksDeps,
    session: Session,
    call: ToolCall,
    tool: AgentTool
) =>
    Effect.gen(function* () {
        session.tool = {
            name: tool.name,
            since: yield* Clock.currentTimeMillis,
        };

        const output = yield* runToolCall(deps, session, call, tool);

        yield* notifyGates(deps, session, call, tool, output);

        return output;
    }).pipe(
        Effect.ensuring(
            Effect.gen(function* () {
                session.tool = undefined;
                yield* markProgress(session);
            })
        )
    );

/**
 * A long history becomes a summary and its newest part; the Journal keeps the raw messages. A summary that fails
 * changes nothing: the run goes on with the history it has.
 */
const compact = (
    deps: SessionHooksDeps,
    session: Session,
    history: ReadonlyArray<Prompt.Message>,
    tokens: number
) =>
    Effect.gen(function* () {
        const ticket = session.ticket.id;

        const summary = yield* compactByTokens(
            history,
            tokens,
            deps.config
        ).pipe(withModel(deps.llm.worker), Effect.result);

        if (Result.isFailure(summary)) {
            yield* Effect.logWarning("compaction failed", {
                ticket,
                error: summary.failure.message.slice(0, 500),
            });

            return undefined;
        }

        const shorter = summary.success;

        if (shorter === undefined) return undefined;

        yield* deps.journal.checkpoint(ticket, shorter);
        yield* Effect.logInfo("agent compacted", {
            ticket,
            tokens,
            from: history.length,
            to: shorter.length,
        });

        return shorter;
    });
