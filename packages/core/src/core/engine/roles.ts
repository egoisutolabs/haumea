// The roles of the Engine: each caller gets the commands it needs, not the whole Engine.
import type { EngineService } from "./service.ts";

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
