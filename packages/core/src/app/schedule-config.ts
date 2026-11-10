// The checks of the config's schedules at load: each one names a rule of the Policy, has its admission row, posts to a
// configured Source, and has a cron that parses. A schedule the Policy does not admit would never run, so the start
// stops with the line to add.
import { Result } from "effect";
import { cronOf, SCHEDULE_SOURCE } from "../core/schedules.ts";
import type { Schedule } from "../core/models/schedule.ts";
import type { PolicyConfig } from "../core/policy/config.ts";

const SCHEDULE_ID = /^[a-z][a-z0-9-]*$/;

/** What the checks read of the config. */
interface Checked {
    readonly sourceIds: ReadonlyArray<string>;
    readonly policy: PolicyConfig;
    readonly schedules: ReadonlyArray<Schedule>;
}

const problemOf = (config: Checked, schedule: Schedule): string | undefined => {
    const name = `Schedule "${schedule.id}"`;

    if (!SCHEDULE_ID.test(schedule.id))
        return `${name}: an id must match ${SCHEDULE_ID.source}`;

    if (Result.isFailure(cronOf(schedule)))
        return `${name}: the cron "${schedule.cron}" or the time zone "${schedule.tz ?? "UTC"}" is not valid`;

    if (!config.policy.rules.some((rule) => rule.id === schedule.rule))
        return `${name}: the Policy has no rule "${schedule.rule}"`;

    if (!config.sourceIds.includes(schedule.post.source))
        return `${name}: it posts to "${schedule.post.source}", which is not a configured Source`;

    const row = config.policy.sources[SCHEDULE_SOURCE]?.admission[schedule.id];

    if (row?.unlistedUnaddressed !== "inferred")
        return `${name}: the Policy does not admit it. Add policy.sources.schedule.admission["${schedule.id}"] = { "unlistedUnaddressed": "inferred" }`;

    return undefined;
};

/** The first problem of the config's schedules, if there is one. */
export const scheduleProblems = (config: Checked): string | undefined => {
    const schedules = config.schedules;
    const ids = schedules.map((schedule) => schedule.id);
    const twice = ids.find((id, index) => ids.indexOf(id) !== index);

    if (twice !== undefined) return `Schedule "${twice}" is there twice`;

    for (const schedule of schedules) {
        const problem = problemOf(config, schedule);

        if (problem !== undefined) return problem;
    }

    return undefined;
};
