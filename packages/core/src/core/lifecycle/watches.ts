// The watches of a Ticket (design part B): set one, take a poll's result, cancel one. A poll ends the watch or polls
// again. A watch ends with one Input to the Ticket, so its agent wakes; the Ticket's end drops them all
// (`lifecycle/ticket.ts`).
import type { Watch, WatchSpec } from "../models/watch.ts";
import { isOpen, type Ticket } from "../models/ticket.ts";
import { holds, resultHash } from "../watch-condition.ts";
import { addInput } from "./execution.ts";
import { next, refused, Work, type Step } from "./step.ts";

/** Failed polls in a row that stop a watch. */
export const MAX_FAILURES = 3;

/** The result text an Input carries, at most. */
const RESULT_CHARS = 2000;

/** What one poll gave: the tool's answer, or a reason the watch cannot poll again. */
export type Polled =
    | {
          readonly kind: "answered";
          readonly callId: string;
          readonly text: string;
          readonly failed: boolean;
      }
    | { readonly kind: "stopped"; readonly why: string };

const minutesSince = (watch: Watch, now: number): number =>
    Math.round((now - Date.parse(watch.at)) / 60_000);

/** End a watch with one Input to the Ticket, which its current Assignment gets. */
const finish = (
    ticket: Ticket,
    watch: Watch,
    reason: string,
    now: number
): Step => {
    const last =
        watch.last === undefined
            ? ""
            : ` Last result: [call ${watch.last.callId}] ${watch.last.text.slice(0, RESULT_CHARS)}`;

    return addInput(
        {
            ...ticket,
            watches: (ticket.watches ?? []).filter(
                (entry) => entry.id !== watch.id
            ),
        },
        {
            id: `note:watch:${ticket.id}:${watch.id}`,
            kind: "note",
            at: new Date(now).toISOString(),
            text: `watch ${watch.id} (${watch.note}): ${reason}.${last}`,
        },
        true
    );
};

/** Keep the watch, changed, and poll again after `delay` ms. */
const again = (
    ticket: Ticket,
    watch: Watch,
    delay: number,
    now: number
): Step =>
    next(
        {
            ...ticket,
            watches: (ticket.watches ?? []).map((entry) =>
                entry.id === watch.id ? watch : entry
            ),
        },
        [Work.ArmWatch({ watchId: watch.id, due: now + delay })]
    );

/**
 * Take a poll's result: the watch ends when its condition holds, at its deadline, after `MAX_FAILURES` failed polls
 * in a row, or when it cannot poll again; else it polls again, later after a failure. Refused for a watch the Ticket
 * no longer has.
 */
export const polled = (
    ticket: Ticket | undefined,
    watchId: string,
    result: Polled,
    now: number
): Step => {
    if (ticket === undefined) return refused("gone");

    if (!isOpen(ticket)) return refused("ended");

    const watch = (ticket.watches ?? []).find((entry) => entry.id === watchId);

    if (watch === undefined) return refused("not-current");

    if (result.kind === "stopped")
        return finish(ticket, watch, `stopped, ${result.why}`, now);

    const late = now >= Date.parse(watch.deadline);

    if (result.failed) {
        const failures = watch.failures + 1;
        const failing = { ...watch, polls: watch.polls + 1, failures };

        if (failures >= MAX_FAILURES)
            return finish(
                ticket,
                failing,
                `stopped, the tool failed ${failures} times: ${result.text.slice(0, 300)}`,
                now
            );

        return late
            ? finish(ticket, failing, "deadline, the last poll failed", now)
            : again(ticket, failing, watch.every * 1000 * 2 ** failures, now);
    }

    const polledWatch: Watch = {
        ...watch,
        polls: watch.polls + 1,
        failures: 0,
        firstHash: watch.firstHash ?? resultHash(result.text),
        last: { callId: result.callId, text: result.text },
    };

    const after = `after ${polledWatch.polls} polls (${minutesSince(watch, now)} min)`;

    if (
        watch.until !== undefined &&
        holds(watch.until, result.text, watch.firstHash)
    )
        return finish(ticket, polledWatch, `condition met ${after}`, now);

    if (late)
        return finish(
            ticket,
            polledWatch,
            watch.until === undefined
                ? `the time is up ${after}`
                : `deadline, condition not met ${after}`,
            now
        );

    return again(ticket, polledWatch, watch.every * 1000, now);
};

/** At most this many active watches on one Ticket. */
export const MAX_WATCHES = 3;

/** Seconds between polls, at least. */
export const MIN_EVERY = 30;

/** A watch lasts this many minutes at most. */
export const MAX_MINUTES = 1440;

/** Why the spec cannot be a watch of the Ticket, if it cannot. The tool's tier is the caller's check. */
export const watchProblem = (
    ticket: Ticket,
    spec: WatchSpec
): string | undefined => {
    if (!isOpen(ticket)) return "the Ticket ended";

    if ((ticket.watches ?? []).length >= MAX_WATCHES)
        return `a Ticket has at most ${MAX_WATCHES} active watches`;

    if (!(spec.every >= MIN_EVERY))
        return `every must be at least ${MIN_EVERY} seconds`;

    if (!(spec.minutes > 0 && spec.minutes <= MAX_MINUTES))
        return `minutes must be more than 0 and at most ${MAX_MINUTES}`;

    return undefined;
};

/** Set a watch; its first poll is due one interval from `now` (epoch ms). Check `watchProblem` first. */
export const arm = (ticket: Ticket, spec: WatchSpec, now: number): Step => {
    const count = (ticket.watchCount ?? 0) + 1;

    const base = {
        id: `w${count}`,
        tool: spec.tool,
        args: spec.args,
        every: spec.every,
        deadline: new Date(now + spec.minutes * 60_000).toISOString(),
        note: spec.note,
        polls: 0,
        failures: 0,
        at: new Date(now).toISOString(),
    };

    const watch: Watch =
        spec.until === undefined ? base : { ...base, until: spec.until };

    return next(
        {
            ...ticket,
            watches: [...(ticket.watches ?? []), watch],
            watchCount: count,
        },
        [Work.ArmWatch({ watchId: watch.id, due: now + spec.every * 1000 })]
    );
};

/** Cancel a watch the Ticket has. Refused for one it does not have. */
export const cancel = (ticket: Ticket | undefined, watchId: string): Step => {
    if (ticket === undefined) return refused("gone");

    if (!(ticket.watches ?? []).some((entry) => entry.id === watchId))
        return refused("not-current");

    return next(
        {
            ...ticket,
            watches: (ticket.watches ?? []).filter(
                (entry) => entry.id !== watchId
            ),
        },
        [Work.DropWatch({ watchId })]
    );
};

/** True while the Ticket has an active watch. */
export const watching = (ticket: Ticket): boolean =>
    (ticket.watches ?? []).length > 0;
