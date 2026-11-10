// What an answer of the GitHub API means for a message: refused for good, or worth another try.
/**
 * Whether GitHub refused the message itself: a 4xx answer other than a timeout or a rate limit. A 403 with a
 * rate-limit header is a rate limit. Such a message parks in the outbox instead of retrying.
 */
export const refused = (
    status: number | undefined,
    headers: Readonly<Record<string, string | undefined>> = {}
): boolean => {
    if (status === undefined || status < 400 || status >= 500) return false;

    if (status === 408 || status === 429) return false;

    const limited =
        headers["retry-after"] !== undefined ||
        headers["x-ratelimit-remaining"] === "0";

    return !(status === 403 && limited);
};
