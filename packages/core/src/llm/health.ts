// Owns what a failed model request means for a person: the plain sentence with its cause and the one thing to do,
// and the entry of each model role on the health board (`model: worker`, `model: assessor`).
import { Effect, Option, Ref } from "effect";
import type { AiError } from "effect/ai";
import { HealthBoard } from "../core/health.ts";

/** The board name of a model role's endpoint. */
export const modelBoardName = (role: string): string => `model: ${role}`;

/** Whether a board name is a model role's. Work cannot start while such a part is not `ok` (`health-route.ts`). */
export const isModelBoardName = (name: string): boolean =>
    name.startsWith("model: ");

/** What is known of the model that was asked: who answers (for the sentence), and the model's name. */
export interface AskedModel {
    /** Such as `The model endpoint http://127.0.0.1:4000`. */
    readonly subject?: string;
    readonly model?: string;
    /** The model is a plugin's own `generate`: a failure is told with the plugin's cause, and no address. */
    readonly custom?: boolean;
}

/** Why a model request failed, for a person. */
export interface ModelFault {
    /** What happened, such as `The model endpoint http://127.0.0.1:4000 did not answer.` */
    readonly cause: string;
    /** The one thing to do about it. */
    readonly action: string;
    /**
     * Whether the endpoint itself is at fault: it did not answer, or it refused the key, the model or the request
     * rate. `false` when it answered and haumea could not use the answer: the next request may work.
     */
    readonly endpoint: boolean;
}

/** The origin of a request's address, or nothing when the text is no address. */
const originOf = (url: string): string | undefined => {
    try {
        return new URL(url).origin;
    } catch {
        return undefined;
    }
};

/** The HTTP status of the endpoint's answer, when the failure has one. */
const statusOf = (reason: AiError.AiErrorReason): number | undefined =>
    "http" in reason ? reason.http?.response?.status : undefined;

const ADDRESS =
    "Check that it runs and that `models.url` in haumea.json is its address (the secret LITELLM_URL in a new setup).";

const KEY =
    "Check `models.apiKey` in haumea.json (the secret LITELLM_API_KEY in a new setup), then start haumea again.";

const LOG = "Look at the endpoint's own log for this time.";

const PLUGIN_LOG =
    "The cause is in the plugin: fix its `generate` or the endpoint it calls. haumea's log has the same cause under \"a plugin's model failed\".";

/** The most characters of a plugin's own cause in a sentence for a person. */
const CAUSE_CHARS = 200;

/**
 * The fault of a plugin's own model, for the two failures only it has: its `generate` threw, or gave no answer in
 * time. The cause is the plugin's own words, already redacted for the secrets the host handed to the plugin.
 */
const customFault = (
    reason: AiError.AiErrorReason,
    subject: string
): ModelFault | undefined => {
    if (reason._tag === "NetworkError")
        return {
            cause: `${subject} gave no answer in time.`,
            action: PLUGIN_LOG,
            endpoint: true,
        };

    if (reason._tag === "InvalidOutputError")
        return {
            cause: `${subject} gave an answer that haumea cannot use: ${reason.description.replace(/^.*cannot be used: /s, "").slice(0, CAUSE_CHARS)}`,
            action: "`generate` must answer { text?, toolCalls?: [{ id, name, arguments }], usage? } and nothing else.",
            endpoint: false,
        };

    if (reason._tag !== "InternalProviderError") return undefined;

    const told = /failed: ([\s\S]*)$/.exec(reason.description)?.[1]?.trim();

    const short =
        told === undefined || told === ""
            ? ""
            : `: ${told.length > CAUSE_CHARS ? `${told.slice(0, CAUSE_CHARS)}…` : told}`;

    return {
        cause: `${subject} failed${short}${/[.!?…]$/.test(short) ? "" : "."}`,
        action: PLUGIN_LOG,
        endpoint: true,
    };
};

/**
 * A failed model request as a person reads it: no error class name and no chain of causes. `asked` names the
 * endpoint and the model when the caller knows them; a network failure names its own address.
 */
export const modelFault = (
    error: AiError.AiError,
    asked: AskedModel = {}
): ModelFault => {
    const reason = error.reason;
    const status = statusOf(reason);

    const origin =
        reason._tag === "NetworkError" ? originOf(reason.url) : undefined;

    const subject =
        asked.subject ??
        (origin === undefined
            ? "The model endpoint"
            : `The model endpoint ${origin}`);

    const model = asked.model === undefined ? "" : ` ${asked.model}`;

    const fault = (cause: string, action: string) => ({
        cause,
        action,
        endpoint: true,
    });

    if (asked.custom === true) {
        const own = customFault(reason, subject);

        if (own !== undefined) return own;
    }

    if (reason._tag === "NetworkError")
        return fault(`${subject} did not answer.`, ADDRESS);

    if (reason._tag === "AuthenticationError")
        return fault(`${subject} refused the key (${status ?? 401}).`, KEY);

    if (status === 404)
        return fault(
            `${subject} does not know the model${model} (404).`,
            "Check the model names in `models` of haumea.json, and that `models.url` ends as the endpoint expects (often `/v1`)."
        );

    if (reason._tag === "RateLimitError")
        return fault(
            `${subject} refused the request because of its rate limit (${status ?? 429}).`,
            "Wait a minute, or raise the limit at the endpoint."
        );

    if (reason._tag === "QuotaExhaustedError")
        return fault(
            `${subject} says that its budget is used up.`,
            "Raise the budget of the key at the endpoint."
        );

    if (
        reason._tag === "InternalProviderError" ||
        reason._tag === "UnknownError"
    )
        return fault(
            status === undefined
                ? `${subject} failed.`
                : `${subject} failed (status ${status}).`,
            LOG
        );

    if (reason._tag === "InvalidRequestError")
        return {
            cause: `${subject} refused the request (${status ?? 400}).`,
            action: LOG,
            endpoint: false,
        };

    return {
        cause: `The model${model} gave an answer that haumea could not use.`,
        action: "Send the message again. If it happens each time, try another model.",
        endpoint: false,
    };
};

/** The fault in one line: the cause, then what to do. */
export const faultLine = (fault: ModelFault): string =>
    `${fault.cause} ${fault.action}`;

/**
 * A failed model request in one line for a person, such as a log line at warning level: the cause, then what to
 * do. The error's own text, with its class names and its chain of causes, belongs at debug level only.
 */
export const plainFailure = (
    error: AiError.AiError,
    asked: AskedModel = {}
): string => faultLine(modelFault(error, asked));

/** A model that gave no answer within the time its caller gave it. */
const silentFault = (asked: AskedModel): ModelFault => ({
    cause: `${asked.subject ?? "The model endpoint"} gave no answer in time.`,
    action: "Check that it runs and is not overloaded. haumea asks again by itself.",
    endpoint: true,
});

/** What the model service reports of one role: the role's state after each request. */
export interface ModelHealth {
    /** A request got an answer. */
    readonly answered: Effect.Effect<void>;
    /** A request failed. Only a fault of the endpoint changes the board. */
    readonly failed: (error: AiError.AiError) => Effect.Effect<void>;
    /** A request was cut before it had an answer: by a time limit, or by a stop. Alone it changes nothing. */
    readonly cut: Effect.Effect<void>;
    /** The caller's time limit for one request passed with no answer: the model hangs. */
    readonly silent: Effect.Effect<void>;
    /**
     * A time limit over more than one request passed, such as an assessment's. The model hangs only when a
     * request was cut by it; else the time went elsewhere, and the board does not change.
     */
    readonly silentIfCut: Effect.Effect<void>;
}

const UNWATCHED: ModelHealth = {
    answered: Effect.void,
    failed: () => Effect.void,
    cut: Effect.void,
    silent: Effect.void,
    silentIfCut: Effect.void,
};

/**
 * The health entry of one model role. It starts `ok`, turns `degraded` when the endpoint fails a request, with the
 * cause and what to do, and turns `ok` again with the next request that gets an answer. A request that gets no
 * answer within its caller's time limit turns it `degraded` as well. Without a health board in the context (a
 * test, a one-off command) it reports nothing.
 */
export const modelHealth = (
    role: string,
    asked: AskedModel
): Effect.Effect<ModelHealth> =>
    Effect.gen(function* () {
        const board = yield* Effect.serviceOption(HealthBoard);

        if (Option.isNone(board)) return UNWATCHED;

        const name = modelBoardName(role);
        // Whether the last request of this role was cut before it had an answer.
        const wasCut = yield* Ref.make(false);

        yield* board.value.report(name, "ok", "no request yet");

        const silent = Ref.set(wasCut, false).pipe(
            Effect.andThen(
                Effect.logWarning("model request got no answer in time", {
                    role,
                    error: faultLine(silentFault(asked)),
                })
            ),
            Effect.andThen(
                board.value.report(
                    name,
                    "degraded",
                    faultLine(silentFault(asked))
                )
            )
        );

        return {
            answered: Ref.set(wasCut, false).pipe(
                Effect.andThen(board.value.report(name, "ok", "answers"))
            ),
            failed: (error: AiError.AiError) => {
                const fault = modelFault(error, asked);

                // A person reads the warning: it is the sentence. The technical chain is for a debug session.
                return Ref.set(wasCut, false).pipe(
                    Effect.andThen(
                        Effect.logWarning("model request failed", {
                            role,
                            error: faultLine(fault),
                        })
                    ),
                    Effect.andThen(
                        Effect.logDebug("model request failed: the error", {
                            role,
                            error: String(error).slice(0, 1000),
                        })
                    ),
                    Effect.andThen(
                        fault.endpoint
                            ? board.value.report(
                                  name,
                                  "degraded",
                                  faultLine(fault)
                              )
                            : Effect.void
                    )
                );
            },
            cut: Ref.set(wasCut, true),
            silent,
            silentIfCut: Ref.get(wasCut).pipe(
                Effect.flatMap((cut) => (cut ? silent : Effect.void))
            ),
        };
    });

/**
 * Report what a check of a role's model found at the start, before any request: `degraded` with the cause from
 * the first second when it does not answer, so that `/ready` and the Overview do not show a dead model as healthy.
 * The next request of the role that gets an answer turns the entry `ok` again, as after any failure.
 */
export const reportStartCheck = (
    role: string,
    problem: string | undefined
): Effect.Effect<void, never, HealthBoard> =>
    Effect.flatMap(HealthBoard, (board) =>
        problem === undefined
            ? board.report(
                  modelBoardName(role),
                  "ok",
                  "answered the check at the start; no request yet"
              )
            : board.report(modelBoardName(role), "degraded", problem)
    );
