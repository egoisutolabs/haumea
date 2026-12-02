// What needs a person, ranked: the operator's inbox as one list of typed entries (work that waits and messages
// that were not judged), what failed first, then what waits too long, then the decisions by age. Beside it, the
// state of the judging of new messages, and the three steps of a first setup with their state. It only reads.
import type { Decision } from "../core/models/decision.ts";
import type { Health } from "../core/health.ts";
import type { Thread } from "../core/models/thread.ts";
import type { Trigger } from "../core/models/trigger.ts";
import type { PolicyConfig } from "../core/policy/config.ts";
import { globMatches } from "../core/policy/tools.ts";
import { unavailableText } from "./activity.ts";
import type { Need } from "./person/needs.ts";
import { ranked, type WaitReason } from "./person/reason.ts";
import type { TicketRow } from "./views.ts";

/** One entry of the inbox: a piece of work that waits for a person, or a message haumea could not judge. */
export interface InboxItem {
    /** The Ticket's id, or the id of the message. */
    readonly id: string;
    readonly type: "work" | "message";
    /** Why it is here: the kind, the sentence, the age, the actions. */
    readonly reason: WaitReason;
    readonly title: string;
    /** For work a person asked for: the person's own words. */
    readonly request?: string | undefined;
    readonly actor?: string | undefined;
    readonly source?: string | undefined;
    /** For work: its row, and what it needs with the answer's place. */
    readonly row?: TicketRow;
    readonly need?: Need | undefined;
    /** For a message: what a person names to have it judged again, and to dismiss it. */
    readonly triggerId?: string;
    readonly decisionId?: string;
}

/** How many entries the inbox holds, by what they are. `total` is every entry, each counted once. */
export interface InboxCounts {
    readonly failed: number;
    /** What waits for a decision, the late ones included. */
    readonly decisions: number;
    readonly late: number;
    readonly total: number;
}

const ORDER = { failed: 0, late: 1, decision: 2 } as const;

/** What failed first, then what is late, then the decisions; in each group the one that waits longest first. */
export const inboxOrder = (left: InboxItem, right: InboxItem): number =>
    ORDER[left.reason.group] - ORDER[right.reason.group] ||
    left.reason.since - right.reason.since ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

export const inboxCounts = (items: ReadonlyArray<InboxItem>): InboxCounts => {
    const failed = items.filter((item) => item.reason.group === "failed");

    return {
        failed: failed.length,
        decisions: items.length - failed.length,
        late: items.filter((item) => item.reason.late).length,
        total: items.length,
    };
};

/** The rows that wait for a person as entries. A row whose reason nobody looked up is no entry. */
export const workItems = (
    rows: ReadonlyArray<TicketRow>,
    needs: ReadonlyMap<string, Need>
): ReadonlyArray<InboxItem> => {
    const seen = new Set<string>();

    return rows.flatMap((row): InboxItem[] => {
        if (row.reason === undefined || seen.has(row.id)) return [];

        seen.add(row.id);

        return [
            {
                id: row.id,
                type: "work",
                reason: row.reason,
                title: row.title,
                request: row.request,
                actor: row.actor,
                source: row.source,
                row,
                need: needs.get(row.id),
            },
        ];
    });
};

const time = (at: string | undefined): number => {
    const parsed = Date.parse(at ?? "");

    return Number.isNaN(parsed) ? 0 : parsed;
};

/**
 * The newest Decision of each message, from Decisions in any order. A message that was judged again has two
 * records: only the newest one says what became of it.
 */
export const newestOfEach = (
    decisions: ReadonlyArray<Decision>
): ReadonlyArray<Decision> => {
    const newest = new Map<string, Decision>();

    for (const decision of decisions) {
        const known = newest.get(decision.triggerId);

        if (known === undefined || time(decision.at) >= time(known.at))
            newest.set(decision.triggerId, decision);
    }

    return [...newest.values()];
};

/** The ids of the messages that wait for their Decision now: an Eval runs on them, or they are queued. */
export const waitingIds = (
    threads: ReadonlyArray<Thread>
): ReadonlySet<string> =>
    new Set(
        threads.flatMap((thread) => [
            ...(thread.evaluating ?? []),
            ...(thread.queued ?? []),
        ])
    );

/**
 * The messages that were not judged, as entries: the newest Decision of the message is `unavailable`, nobody
 * dismissed it, and the message does not wait for a new judgement now.
 */
export const notJudgedItems = (
    decisions: ReadonlyArray<Decision>,
    triggerOf: (id: string) => Trigger | undefined,
    waiting: ReadonlySet<string>,
    now: number
): ReadonlyArray<InboxItem> =>
    newestOfEach(decisions).flatMap((decision): InboxItem[] => {
        if (
            decision.kind !== "unavailable" ||
            decision.dismissed === true ||
            waiting.has(decision.triggerId)
        )
            return [];

        const trigger = triggerOf(decision.triggerId);

        return [
            {
                id: decision.triggerId,
                type: "message",
                reason: ranked(
                    {
                        kind: "not-judged",
                        said: "haumea could not decide what to do with this message.",
                        detail: unavailableText(decision.reason),
                        since: time(decision.at),
                        actions: ["judge-again", "dismiss"],
                    },
                    now
                ),
                title: (trigger?.text ?? decision.triggerId).slice(0, 280),
                actor: trigger?.actor.name ?? trigger?.actor.id,
                source: trigger?.source,
                triggerId: decision.triggerId,
                decisionId: decision.id,
            },
        ];
    });

// The judging of new messages.

/** A message that waits longer than this for its Decision is no normal wait: thirty seconds. */
export const JUDGING_SLOW_AFTER = 30_000;

/** How the judging of new messages is: it works, it is slow, or the last judgement failed. */
export interface Judging {
    readonly state: "ok" | "slow" | "failing";
    /** How many messages wait for their Decision now. */
    readonly waiting: number;
    /** Since when the oldest of them waits, in epoch milliseconds. */
    readonly oldestAt?: number;
    /** The last judgement that failed, when no later one worked. */
    readonly failed?: {
        readonly at: number;
        readonly why: string;
        readonly triggerId: string;
    };
    /** The state as a sentence a person reads. */
    readonly said: string;
}

/**
 * The state of the judging, from the records: the messages that wait and since when, and whether the newest
 * judgement of all ended as `unavailable`. `assessor` is the health entry of the model that judges, when the
 * board has one.
 */
export const judgingOf = (
    waiting: ReadonlyArray<Trigger>,
    decisions: ReadonlyArray<Decision>,
    assessor: Health | undefined,
    now: number
): Judging => {
    const oldest = waiting.reduce<number | undefined>(
        (least, trigger) =>
            least === undefined || time(trigger.at) < least
                ? time(trigger.at)
                : least,
        undefined
    );

    const newest = decisions.reduce<Decision | undefined>(
        (latest, decision) =>
            latest === undefined || time(decision.at) >= time(latest.at)
                ? decision
                : latest,
        undefined
    );

    const count = { waiting: waiting.length };
    const since = oldest === undefined ? {} : { oldestAt: oldest };

    if (newest?.kind === "unavailable" && newest.dismissed !== true)
        return {
            state: "failing",
            ...count,
            ...since,
            failed: {
                at: time(newest.at),
                why: unavailableText(newest.reason),
                triggerId: newest.triggerId,
            },
            said: "The last message could not be judged, and none was judged since.",
        };

    if (assessor !== undefined && assessor.state !== "ok")
        return {
            state: "failing",
            ...count,
            ...since,
            said: "The model that judges messages does not answer. A new message is stored, and it is not judged until the model answers.",
        };

    if (oldest !== undefined && now - oldest > JUDGING_SLOW_AFTER)
        return {
            state: "slow",
            ...count,
            ...since,
            said: `${waiting.length === 1 ? "A message waits" : `${waiting.length} messages wait`} for a decision longer than usual.`,
        };

    return {
        state: "ok",
        ...count,
        ...since,
        said:
            waiting.length === 0
                ? "New messages are judged as they come."
                : "haumea judges a message now.",
    };
};

/** The board name of the part that judges new messages. */
export const EVALS = "evals";

/**
 * The health board with the judging said truthfully: while the judging fails or is slow, the part that judges
 * is not `ok`, whatever its loop reports. A loop that runs and a model that fails are one broken thing for a
 * person.
 */
export const healthWithJudging = (
    board: Readonly<Record<string, Health>>,
    judging: Judging,
    now: number
): Readonly<Record<string, Health>> =>
    judging.state === "ok"
        ? board
        : {
              ...board,
              [EVALS]: {
                  state: "degraded",
                  detail: judging.failed?.why ?? judging.said,
                  since: judging.failed?.at ?? judging.oldestAt ?? now,
              },
          };

// The first setup.

/** One step of a first setup: whether it is done, what it says, and the one command or place that does it. */
export interface SetupStep {
    readonly id: "model" | "source" | "tools";
    readonly done: boolean;
    readonly title: string;
    /** The state in a sentence: what works, or what is missing. */
    readonly said: string;
    /** The command that does the step, when one does. */
    readonly command?: string;
    /** The place of the dashboard that does it: a destination and its part. */
    readonly place: readonly [string, ...string[]];
    readonly placeLabel: string;
}

/** What the setup steps are told. */
export interface SetupFacts {
    readonly health: Readonly<Record<string, Health>>;
    /** The enabled Source instances: id and kind. */
    readonly sources: ReadonlyArray<{
        readonly id: string;
        readonly kind: string;
    }>;
    /** Whether any message ever reached haumea. */
    readonly received: boolean;
    readonly policy: PolicyConfig;
    /** The names of the connected tools. */
    readonly tools: ReadonlyArray<string>;
}

/** The three steps to a setup that works: a model that answers, a Source that receives, a tool with a rule. */
export const setupSteps = (facts: SetupFacts): ReadonlyArray<SetupStep> => {
    const models = Object.entries(facts.health).filter(([name]) =>
        name.startsWith("model: ")
    );

    const down = models.find(([, entry]) => entry.state !== "ok");

    const callable = facts.tools.filter((tool) =>
        facts.policy.tools.some(
            (rule) => rule.tier !== "deny" && globMatches(rule.tool, tool)
        )
    );

    const names = facts.sources.map((source) => source.id).join(", ");

    return [
        {
            id: "model",
            done: models.length > 0 && down === undefined,
            title: "A model answers",
            said:
                models.length === 0
                    ? "No model has reported yet."
                    : down === undefined
                      ? "The model for the work and the model that judges messages answer."
                      : down[1].detail,
            command: "haumea doctor",
            place: ["settings", "models"],
            placeLabel: "Models and limits",
        },
        {
            id: "source",
            done: facts.sources.length > 0 && facts.received,
            title: "A Source receives",
            said:
                facts.sources.length === 0
                    ? "No Source is on: nothing can reach haumea."
                    : facts.received
                      ? `Messages arrive through ${names}.`
                      : `${names} ${facts.sources.length === 1 ? "is" : "are"} on, and no message has arrived yet. Send the first one in Ask.`,
            command: "haumea source add <kind> <id>",
            place:
                facts.sources.length === 0 ? ["settings", "sources"] : ["ask"],
            placeLabel:
                facts.sources.length === 0 ? "Sources" : "Send a request",
        },
        {
            id: "tools",
            done: callable.length > 0,
            title: "A tool may run",
            said:
                facts.tools.length === 0
                    ? "No tool is connected: an agent can read and answer, and do nothing else."
                    : callable.length === 0
                      ? `${facts.tools.length} tool${facts.tools.length === 1 ? " is" : "s are"} connected and no tool permission names one, so none can be called.`
                      : `${callable.length} of ${facts.tools.length} connected tool${facts.tools.length === 1 ? "" : "s"} can be called.`,
            command: "haumea policy tool <pattern> <tier>",
            place: ["policy", "tools"],
            placeLabel: "Tool permissions",
        },
    ];
};
