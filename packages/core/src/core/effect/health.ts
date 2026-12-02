// The health of the effect queue (dsh `app/effects.ts` `report`): an effect is retried for ever, so one that keeps
// failing must say so on the health board instead of waiting in silence.
import { PARKED, type ListedEffect } from "../effects.ts";
import type { Health } from "../health.ts";

/** Failed attempts in a row before an effect reports an error (dsh's threshold). */
export const FAILURES_BEFORE_ERROR = 3;

/** The board name of the effects that keep failing. */
export const EFFECT_RETRIES = "effect retries";

/**
 * The state of the stored effects: `degraded` while a waiting effect failed `FAILURES_BEFORE_ERROR` times or more, with
 * the failing kinds and the effect that failed most. A parked effect waits for a person and is not counted: the
 * dashboard lists it.
 */
export const effectHealth = (
    listed: ReadonlyArray<ListedEffect>
): Pick<Health, "state" | "detail"> => {
    const failing = listed
        .filter(
            (row) => row.due !== PARKED && row.attempts >= FAILURES_BEFORE_ERROR
        )
        .sort((left, right) => right.attempts - left.attempts);

    const worst = failing[0];

    if (worst === undefined)
        return { state: "ok", detail: "no effect keeps failing" };

    const kinds = Array.from(new Set(failing.map((row) => row.kind)));

    return {
        state: "degraded",
        detail: `${failing.length} failing (${kinds.join(", ")}); ${worst.kind} ${worst.key} failed ${worst.attempts} times, the last failure: ${worst.error.slice(0, 300)}`,
    };
};
