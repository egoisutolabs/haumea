// Owns the words of the health board for a person: a plain label for each part that haumea reports under a
// technical name, what a failure of it means for the team's work, and the one line that says how the whole is.
import { type Health } from "@/lib/api";
import { span } from "@/lib/format";

/** What a person reads about one part of the health board. */
export interface PartWords {
    /** The name a person reads, such as "Judging of new messages". */
    label: string;
    /** What it means for the team's work while the part does not work. Absent for a part with no known words. */
    impact?: string;
    /** The part's trouble as the end of a sentence: "the model that judges requests does not answer". */
    trouble: string;
}

/** The parts of haumea itself, by the name each one reports under. A new part gets its line here. */
export const HEALTH_PARTS = {
    passes: {
        label: "Self-repair and stall watch",
        impact: "Work that stalls is not found or repaired until this works.",
        trouble: "the self-repair and stall watch does not run",
    },
    "effect retries": {
        label: "Retries of queued work",
        impact: "A piece of queued work keeps failing. Recovery, on the Overview, shows which one and why.",
        trouble: "queued work keeps failing",
    },
    timers: {
        label: "Timers",
        impact: "Schedules, reminders and waits do not fire until this works.",
        trouble: "the timers do not run",
    },
    "timer handlers": {
        label: "Timer handlers",
        impact: "A scheduled step keeps failing. haumea keeps it and tries it again.",
        trouble: "a scheduled step keeps failing",
    },
    effects: {
        label: "Queued work",
        impact: "Agents do not start and messages do not go out until this works.",
        trouble: "queued work does not run",
    },
    "outbound messages": {
        label: "Messages to people and systems",
        impact: "A message did not go out. Recovery, on the Overview, shows which one and why.",
        trouble: "a message did not go out",
    },
    retention: {
        label: "Clean-up of old records",
        impact: "Old records are not removed until this works. The team's work goes on.",
        trouble: "the clean-up of old records does not run",
    },
    evals: {
        label: "Judging of new messages",
        impact: "New messages are not judged until this works.",
        trouble: "new messages are not judged",
    },
    "model: worker": {
        label: "Model for the work",
        impact: "Agents cannot work on Tickets until this model answers.",
        trouble: "the model for the work does not answer",
    },
    "model: assessor": {
        label: "Model that judges requests",
        impact: "New messages are not judged until this model answers.",
        trouble: "the model that judges requests does not answer",
    },
} satisfies Readonly<Record<string, PartWords>>;

const KNOWN = new Map<string, PartWords>(Object.entries(HEALTH_PARTS));

/** The words for the part `name`. A tool server is named by its server; an unknown name shows as it is. */
export const partWords = (name: string): PartWords => {
    const known = KNOWN.get(name);

    if (known !== undefined) return known;

    if (name.startsWith("tools: ")) {
        const server = name.slice("tools: ".length);

        return {
            label: `Tool server ${server}`,
            impact: "Agents cannot use the tools of this server until it connects.",
            trouble: `the tool server ${server} is not connected`,
        };
    }

    if (name.startsWith("model: ")) {
        const role = name.slice("model: ".length);

        return {
            label: `Model ${role}`,
            trouble: `the ${role} model does not answer`,
        };
    }

    return { label: name, trouble: `${name} does not work` };
};

/**
 * The parts that only say that something waits in Recovery: a message that did not go out, a queued step that
 * keeps failing. Recovery lists those things one by one, and the page counts them one time ("1 to recover"): a
 * second and a third line for the same message would be noise at the moment a person needs a clear page.
 */
export const RECOVERY_PARTS: ReadonlySet<string> = new Set([
    "effect retries",
    "outbound messages",
]);

/** The parts that do not work and that Recovery does not already tell, in the board's order. */
export const broken = (
    health: Readonly<Record<string, Health>>
): [string, Health][] =>
    failing(health).filter(([name]) => !RECOVERY_PARTS.has(name));

/** How the whole is while no part has reported: haumea starts, and nothing is known to work or to fail yet. */
export const STARTING = "Starting. No part has reported yet.";

/** The parts that are not `ok`, in the board's order. */
export const failing = (
    health: Readonly<Record<string, Health>>
): [string, Health][] =>
    Object.entries(health).filter(([, entry]) => entry.state !== "ok");

/**
 * How the whole is, in one line for the top of the Overview: what needs a person first, or that all is well and
 * for how long. `now` is the server's time.
 */
export const healthLine = (
    health: Readonly<Record<string, Health>>,
    now: number,
    working: number
): string => {
    const [first, ...more] = broken(health);

    if (first !== undefined) {
        const others =
            more.length === 0
                ? ""
                : `, and ${more.length} more part${more.length === 1 ? "" : "s"}`;

        return `Needs attention: ${partWords(first[0]).trouble}${others}.`;
    }

    const parts = Object.values(health);

    // No part has said that it works: "Healthy" would be a guess. The Health card says the same.
    if (parts.length === 0) return STARTING;

    const running = ` Running for ${span(now - Math.min(...parts.map((entry) => entry.since)))}.`;

    const work =
        working === 0
            ? ""
            : ` ${working} agent${working === 1 ? " works" : "s work"} now.`;

    return `Healthy.${work}${running}`;
};

/** The state of the whole for the status line: a dot's tone, two or three words, and the full sentence. */
export interface ShellStatus {
    tone: "ok" | "error" | "busy";
    /** Short enough for the status line of a phone. */
    text: string;
    /** The full sentence, for the hint. */
    hint: string;
}

/** The short state of the whole for the status line, with the full sentence for its hint. */
export const shellStatus = (
    health: Readonly<Record<string, Health>> | undefined,
    working: number,
    unreachable: boolean,
    /** How many things need a person. With some, "idle" would read as "nothing to do": the line says healthy. */
    needs = 0
): ShellStatus => {
    if (unreachable)
        return {
            tone: "error",
            text: "Not reachable",
            hint: "haumea does not answer this page. Check that it still runs.",
        };

    const failed = broken(health ?? {});

    if (failed.length > 0)
        return {
            tone: "error",
            text: "Needs attention",
            hint: `${failed.map(([name]) => partWords(name).label).join(", ")}: ${failed.length === 1 ? "this part does" : "these parts do"} not work. Open the Overview to see why.`,
        };

    if (Object.keys(health ?? {}).length === 0)
        return {
            tone: "busy",
            text: "Starting",
            hint: "No part of haumea has reported yet. The Overview shows each part when it does.",
        };

    if (working > 0)
        return {
            tone: "busy",
            text: `${working} agent${working === 1 ? "" : "s"} working`,
            hint: `haumea is healthy. ${working} agent${working === 1 ? " works" : "s work"} on a Ticket now.`,
        };

    if (needs > 0)
        return {
            tone: "ok",
            text: "haumea itself is healthy",
            hint: "Every part of haumea works, and no agent works now. What needs you is work that waits for a person, or that failed.",
        };

    return {
        tone: "ok",
        text: "Healthy and idle",
        hint: "haumea is healthy. No agent works now.",
    };
};
