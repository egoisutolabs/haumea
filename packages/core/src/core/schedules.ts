// The rules of schedules (design part C): when a schedule fires next, what one firing does, and the Trigger it makes.
// A run's time is stored in its timer; the next one comes from that stored time, never from a time computed again
// (pi-durable, spec 5.6).
import { Cron, Result } from "effect";
import type { ChatSchedule, Schedule, Timing } from "./models/schedule.ts";
import type { Trigger } from "./models/trigger.ts";

/** The Source id of the Triggers of schedules. */
export const SCHEDULE_SOURCE = "schedule";

/** A run missed by more than this is skipped, not run late. */
export const CATCH_UP_MS = 60 * 60_000;

/** The Thread of a schedule: its runs and their Tickets. */
export const scheduleThread = (id: string): string => `schedule:${id}`;

/** The parsed cron of a schedule, or why it does not parse. */
export const cronOf = (schedule: Timing) =>
    Cron.parse(schedule.cron, schedule.tz ?? "UTC");

/** The first time after `after` (epoch ms) at which the schedule fires. */
export const nextFire = (schedule: Timing, after: number): number => {
    const cron = cronOf(schedule);

    // The config check refuses a cron that does not parse, so this holds for every loaded schedule.
    if (Result.isFailure(cron)) return Number.MAX_SAFE_INTEGER;

    return Cron.next(cron.success, new Date(after + 1)).getTime();
};

/** What one firing of a schedule does. */
export type Firing =
    /** The timer fired before its time: set it again for the same time. */
    | { readonly kind: "early" }
    /** The run is due: make its Trigger. */
    | { readonly kind: "run" }
    /** The run was missed by more than `CATCH_UP_MS`, as after a long stop: record it, do not run it. */
    | { readonly kind: "missed" }
    /** The previous run's Ticket is still open: record it, do not run (its Thread would give it the run). */
    | { readonly kind: "skipped"; readonly ticketId: string };

/**
 * Decide one firing at `now` of the run due `at`, given the open Tickets on the schedule's Thread. Never more than
 * one run for any number of missed times: the caller sets the next time with `nextFire(schedule, now)`.
 */
export const firing = (
    at: number,
    now: number,
    open: ReadonlyArray<string>
): Firing => {
    if (now < at) return { kind: "early" };

    if (now - at > CATCH_UP_MS) return { kind: "missed" };

    const previous = open[0];

    return previous === undefined
        ? { kind: "run" }
        : { kind: "skipped", ticketId: previous };
};

/** The Trigger of one run: a senderless event of the `schedule` Source, which names the run's one rule. */
export const scheduleTrigger = (schedule: Schedule, at: number): Trigger => {
    const time = new Date(at).toISOString();

    return {
        id: `${scheduleThread(schedule.id)}:${time}`,
        source: SCHEDULE_SOURCE,
        threads: [scheduleThread(schedule.id)],
        actor: { source: SCHEDULE_SOURCE, id: "", human: false },
        scope: { row: schedule.id, observed: true },
        text: `Scheduled run of "${schedule.id}" at ${time}, under the rule ${schedule.rule}: ${schedule.text}`,
        channels: [schedule.post],
        rule: schedule.rule,
        at: time,
    };
};

/** A person has at most this many chat schedules. */
export const MAX_PER_PERSON = 5;

/** A chat schedule fires at most once an hour: a watch is the tool for minutes. */
export const MIN_GAP_MS = 60 * 60_000;

/** Why a cron cannot be a chat schedule, if it cannot: it does not parse, or it fires more than once an hour. */
export const timingProblem = (
    timing: Timing,
    now: number
): string | undefined => {
    const cron = cronOf(timing);

    if (Result.isFailure(cron))
        return `the cron "${timing.cron}" or the time zone "${timing.tz ?? "UTC"}" is not valid`;

    const times = Cron.sequence(cron.success, new Date(now));
    let last = times.next().value?.getTime();

    // Two weeks of firings show any gap a cron has.
    for (let index = 0; index < 400 && last !== undefined; index++) {
        const time = times.next().value?.getTime();

        if (time === undefined) break;

        if (time - last < MIN_GAP_MS)
            return "a schedule from chat fires at most once an hour; use a watch for shorter waits";

        if (time - now > 14 * 24 * 60 * 60_000) break;

        last = time;
    }

    return undefined;
};

/** The Trigger of one run of a chat schedule: its owner's request again, addressed, on the schedule's Thread. */
export const chatTrigger = (schedule: ChatSchedule, at: number): Trigger => {
    const time = new Date(at).toISOString();

    return {
        id: `${scheduleThread(schedule.id)}:${time}`,
        source: SCHEDULE_SOURCE,
        threads: [scheduleThread(schedule.id)],
        actor: schedule.owner,
        addressed: "mention",
        scope: { row: schedule.id, observed: false },
        text: `Scheduled run of "${schedule.id}" at ${time}, asked for by ${schedule.owner.name ?? schedule.owner.id}: ${schedule.text}`,
        channels: [schedule.post],
        at: time,
    };
};
