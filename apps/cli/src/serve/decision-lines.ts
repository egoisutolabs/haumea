// The lines `haumea serve` prints for Decisions, on the console a person reads: one plain line for a message that
// started no work for a reason a setting of the Policy changes (a list, a rule, the admission table, the accept
// mode), with the sentence of `policy/reasons.ts`. Accepted work, and the routine of a conversation (a message that
// was not addressed to haumea), print nothing. A message that could not be judged, such as while the model does not
// answer, prints one line with the cause. A flood of events cannot flood the terminal: for each Source and
// reason, one line a minute, and the next line says how many more there were.
import { changedBySetting } from "@haumea/core/core/policy/reasons.ts";

/** What the Engine's log line of a Decision says (`decisionWriter`). `message` is the sentence of its reason. */
export interface LoggedDecision {
    readonly source: string;
    readonly kind: string;
    readonly reason: string;
    /** The sentence of a refusal's code. A Decision of another reason has none. */
    readonly message?: string | undefined;
}

/** How long one Source and reason, or one warning, print no second line, in milliseconds. */
export const QUIET_MS = 60_000;

/**
 * At most one line a minute for each key: answers how many were left out since the last line that printed, or
 * nothing when this one stays out too.
 */
export const oncePerMinute = () => {
    const last = new Map<string, { at: number; skipped: number }>();

    return (key: string, now: number): number | undefined => {
        const before = last.get(key);

        if (before !== undefined && now - before.at < QUIET_MS) {
            before.skipped++;

            return undefined;
        }

        last.set(key, { at: now, skipped: 0 });

        return before?.skipped ?? 0;
    };
};

/**
 * The line for each Decision in turn, or nothing when it prints none. `now` is the time of the log entry in
 * milliseconds. A message that was not judged (`unavailable`) prints too: the cause, and that it started no work.
 */
export const decisionLines = () => {
    const due = oncePerMinute();

    return (decision: LoggedDecision, now: number): string | undefined => {
        const unjudged = decision.kind === "unavailable";

        if (
            !unjudged &&
            (decision.kind !== "ignore" ||
                decision.message === undefined ||
                !changedBySetting(decision.reason))
        )
            return undefined;

        const skipped = due(`${decision.source}\n${decision.reason}`, now);

        if (skipped === undefined) return undefined;

        const more =
            skipped === 0
                ? ""
                : ` (${skipped} more like it from ${decision.source} since the last line)`;

        return unjudged
            ? `- ${decision.source}: a message was not judged, and started no work: ${decision.reason.replace(/\.$/, "")}. It is kept: judge it again from the dashboard's Overview when the model answers.${more}`
            : `- ${decision.source}: a message started no work. ${decision.message ?? ""}${more}`;
    };
};
