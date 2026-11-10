// Who may use the operator's dashboard: only a request to the loopback address of this machine (dsh `app/http.ts`).
// The listener binds 127.0.0.1, so no other machine reaches it. These checks stop the two ways a web page in a
// browser on this machine could still reach it: a foreign host name that resolves here, and a cross-site request.
export interface RequestFacts {
    readonly method: string;
    /** The `Host` header. */
    readonly host: string | undefined;
    /** The `Origin` header. A browser sends it with a cross-site request. */
    readonly origin: string | undefined;
    /** The `x-haumea-admin` header. A page of another site cannot set it without a preflight, which gets no answer. */
    readonly marker: string | undefined;
}

/** The header an action must carry, and its value. */
export const MARKER = "x-haumea-admin";

const loopback = (host: string, port: number): boolean =>
    host === `127.0.0.1:${port}` || host === `localhost:${port}`;

/** Why the dashboard refuses a request, or `undefined` when it may go on. */
export const refusal = (
    facts: RequestFacts,
    port: number
): string | undefined => {
    if (facts.host === undefined || !loopback(facts.host, port))
        return "The dashboard answers only on the loopback address of its own machine.";

    if (facts.origin !== undefined && facts.origin !== `http://${facts.host}`)
        return "The dashboard does not answer requests from another site.";

    if (facts.method !== "GET" && facts.marker !== "1")
        return `An action needs the header ${MARKER}: 1.`;

    return undefined;
};
