// What an answer of the GitHub API means for a message: refused for good, or worth another try.
/** The 4xx answers that are tried again. */
const RETRIED: ReadonlySet<number> = new Set([401, 403, 404, 408, 429]);

/**
 * Whether GitHub refused the message itself, so that sending it again as it is cannot work: the target is gone for
 * good (410), or the request is not valid (400, 422 and the like). Such a message parks in the outbox instead of
 * retrying.
 *
 * 401, 403 and 404 are not that (dsh: only a gone target is permanent): a token that ran out, an app that is not
 * installed on the repository yet, or a permission that a person still has to give all answer so, and each can be
 * put right while the message waits. A timeout or a rate limit is tried again too.
 */
export const refused = (status: number | undefined): boolean => {
    if (status === undefined || status < 400 || status >= 500) return false;

    return !RETRIED.has(status);
};
