// Owns dashboard HTTP reads and actions.

import { type PolicyConfig } from "@/lib/api/policy";

/** Reports the outcome of a dashboard action. */
export interface Done {
    done: boolean;
    /** A save of the Policy that another save came before. */
    conflict?: boolean;
    revision?: number;
    /** The id of the Trigger a sent message became. */
    id?: string;
    why?: string;
    error?: string;
    /** What came of a retry of queued work: it ran, it failed one more time, or it still runs. */
    result?: "ran" | "failed" | "running";
    /** The cause of a retry that failed again, in a person's words. */
    cause?: string;
}

/** What the page says when haumea is gone: the request got no answer, or a proxy answered for it. */
export const UNREACHABLE = "haumea does not answer. Check that it still runs.";

/** What the page says when haumea answered with a failure. The cause is in the log, never on the page. */
export const REQUEST_FAILED =
    "haumea could not answer this request. The cause is in its log.";

/**
 * A read that failed, with a sentence for a person as its message. `status` is haumea's own when it refused the
 * request with a sentence: 400 for a query it cannot read, 404 for a record nobody has.
 */
export class ReadError extends Error {
    override readonly name = "ReadError";

    constructor(
        message: string,
        readonly status?: number
    ) {
        super(message);
    }
}

/** The sentence for a failed read. An error of another kind gives the fixed sentence, never its own text. */
export const readProblem = (error: Error | null): string =>
    error instanceof ReadError ? error.message : REQUEST_FAILED;

/** Whether a read failed because haumea has no such record: the page says so, and offers no retry. */
export const notFound = (error: Error | null): boolean =>
    error instanceof ReadError && error.status === 404;

// A gateway status means the listener is gone and something in front of it answered.
const GONE = new Set([502, 503, 504]);

const answered = async (
    path: string,
    init?: RequestInit
): Promise<Response> => {
    try {
        return await (init === undefined ? fetch(path) : fetch(path, init));
    } catch {
        throw new ReadError(UNREACHABLE);
    }
};

/** The sentence of a refused request, or the fixed one when the answer has none. */
const refusalOf = async (response: Response): Promise<string> => {
    try {
        // SAFETY: a refusal of the admin API is `{ error }`; any other body gives the fixed sentence.
        const body = (await response.json()) as { error?: unknown };

        return typeof body.error === "string" && body.error !== ""
            ? body.error
            : REQUEST_FAILED;
    } catch {
        return REQUEST_FAILED;
    }
};

/** Reads a dashboard response. A failure rejects with a `ReadError` that a person can read. */
export const read = async <T>(path: string): Promise<T> => {
    const response = await answered(path);

    if (GONE.has(response.status)) throw new ReadError(UNREACHABLE);

    // A request haumea refused says why in a sentence (`Refused` of the admin API): the page shows it as it is.
    if (response.status === 400 || response.status === 404)
        throw new ReadError(await refusalOf(response), response.status);

    if (!response.ok) throw new ReadError(REQUEST_FAILED);

    try {
        // SAFETY: the page and haumea's dashboard API are one build; each path answers the shape its caller names.
        return (await response.json()) as T;
    } catch {
        throw new ReadError(REQUEST_FAILED);
    }
};

/**
 * Posts a dashboard action with the required operator header. It never rejects: an action that got no answer, or
 * an answer that is not the action's own, is `done: false` with a sentence, so the caller always has a result.
 */
export const act = async (
    path: string,
    body: Readonly<Record<string, string | number | PolicyConfig>> = {}
): Promise<Done> => {
    try {
        const response = await answered(path, {
            method: "POST",
            // The dashboard refuses an action without this header: a page of another site cannot set it.
            headers: {
                "x-haumea-admin": "1",
                "content-type": "application/json",
            },
            body: JSON.stringify(body),
        });

        if (GONE.has(response.status)) return { done: false, why: UNREACHABLE };

        // SAFETY: every action of the dashboard API answers `Done` (`outcome` in `packages/core/src/admin/route.ts`).
        const done = (await response.json()) as Done;

        // A refusal of the guard and a failure inside haumea answer `{ error }` alone.
        return typeof done.done === "boolean"
            ? done
            : { done: false, why: done.error ?? REQUEST_FAILED };
    } catch (error) {
        return {
            done: false,
            why: error instanceof ReadError ? error.message : REQUEST_FAILED,
        };
    }
};
