// The health of the outbox: a message that did not go out must say so where an operator looks, on the health board
// (`/health`, `/ready`, the dashboard) and in `haumea doctor`, and not only in the log. A lost answer is the failure
// a person waits on, so one such message is enough.
import type { Health } from "../health.ts";
import type { StuckReceipt } from "../receipts.ts";

/** The board name of the messages that did not go out. */
export const OUTBOUND = "outbound messages";

/** The messages that did not go out, counted by what haumea still does about them. */
export interface Undelivered {
    /** The Source refused them for good: haumea tries again only at a restart, or when a person says so. */
    readonly parked: number;
    /** Out of attempts: haumea gave them up. */
    readonly abandoned: number;
    /** Failed at least once, and still tried again. */
    readonly retried: number;
    /** The oldest such message: its id, where it goes, and the failure it met as the Source said it. */
    readonly first:
        | {
              readonly id: string;
              readonly source: string;
              readonly error: string;
          }
        | undefined;
}

/** Count the stuck receipts (`Receipts.stuck`). */
export const undeliveredOf = (
    stuck: ReadonlyArray<StuckReceipt>
): Undelivered => {
    const count = (state: StuckReceipt["state"]) =>
        stuck.filter((entry) => entry.state === state).length;

    const first = stuck[0];

    return {
        parked: count("parked"),
        abandoned: count("abandoned"),
        retried: count("pending"),
        first:
            first === undefined
                ? undefined
                : {
                      id: first.message.id,
                      source: first.message.channel.source,
                      error: first.error,
                  },
    };
};

/**
 * One sentence for a person about the messages that did not go out, with where to act, or nothing when every
 * message went out. `haumea doctor` prints it, and the health board holds it.
 */
export const undeliveredText = (found: Undelivered): string | undefined => {
    const count = found.parked + found.abandoned + found.retried;

    if (count === 0) return undefined;

    const parts = [
        ...(found.parked > 0
            ? [
                  `${found.parked} parked (the Source refused, and haumea does not try again by itself)`,
              ]
            : []),
        ...(found.abandoned > 0
            ? [`${found.abandoned} given up after the last attempt`]
            : []),
        ...(found.retried > 0 ? [`${found.retried} still tried again`] : []),
    ];

    const cause =
        found.first === undefined
            ? ""
            : ` The oldest is for ${found.first.source}${found.first.error === "" ? "" : `: ${found.first.error.slice(0, 300)}`}`;

    return `${count} message${count === 1 ? "" : "s"} did not go out: ${parts.join(", ")}.${cause} The dashboard's Recovery page lists each with its cause and a Retry; a restart of haumea also tries a parked message again.`;
};

/** The state of the outbox for the health board: `degraded` while a message did not go out. */
export const outboundHealth = (
    stuck: ReadonlyArray<StuckReceipt>
): Pick<Health, "state" | "detail"> => {
    const text = undeliveredText(undeliveredOf(stuck));

    return text === undefined
        ? { state: "ok", detail: "every message went out" }
        : { state: "degraded", detail: text };
};
