// Owns the steps of a trace: an agent's history, read as what happened in order. A tool call and its result are
// one step, so a person reads the input beside the output; a call of `haumea_report` is the Report it made, not
// a tool call; and each call carries what haumea recorded about it (`calls` of the Ticket).
import {
    type CallRecord,
    type HistoryMessage,
    type HistoryPart,
    type Report,
} from "@/lib/api";

/** A message the agent read: from a person, an event, or the host. */
export interface ReadStep {
    kind: "read";
    key: string;
    from: HistoryPart["from"];
    text: string;
}

/** What the agent wrote. */
export interface SaidStep {
    kind: "said";
    key: string;
    text: string;
}

/**
 * One tool call with its result. `output` is absent while the call has no result. `record` is what haumea
 * recorded about the call; an answer of an older haumea has none, and the step then tells only ran from failed.
 */
export interface CallStep {
    kind: "call";
    /** The id of the call when it has one: the address names an open step by it. */
    key: string;
    /** The id of the call, by which its structured data is found. */
    id: string | undefined;
    name: string;
    input: string;
    output: string | undefined;
    state: CallRecord["state"];
    record: CallRecord | undefined;
}

/** A Report the agent made by calling `haumea_report`. */
export interface ReportStep {
    kind: "report";
    key: string;
    /** `progress`, `ready`, `blocked` and the like. Absent when the call's arguments name none. */
    state: string | undefined;
    text: string;
    /** The Report of the Ticket that this call made, when the page has it. */
    report: Report | undefined;
    /** The host did not take the Report, and said why. */
    refused: string | undefined;
}

/** The instructions the agent got from the host: its system prompt. */
export interface BriefStep {
    kind: "brief";
    key: string;
    text: string;
}

export type Step = ReadStep | SaidStep | CallStep | ReportStep | BriefStep;

/** The host's tool that records a Report. */
const REPORT_TOOL = "haumea_report";

/** What a call of `haumea_report` says, read from its arguments. */
interface Reported {
    state: string | undefined;
    text: string;
}

const NOTHING: Reported = { state: undefined, text: "" };

/** The state and the text of a Report, read from the arguments of the call that made it. */
const reported = (input: string): Reported => {
    try {
        const args: unknown = JSON.parse(input);

        if (typeof args !== "object" || args === null) return NOTHING;

        return {
            state:
                "state" in args && typeof args.state === "string"
                    ? args.state
                    : undefined,
            text:
                "text" in args && typeof args.text === "string"
                    ? args.text
                    : "",
        };
    } catch {
        return NOTHING;
    }
};

/**
 * The steps of a history, in its order. Each call is paired with the result that has its id, wherever that
 * result stands; a result with no call in the history is a step with no input. `calls` are the Ticket's call
 * records and `reports` its Reports.
 */
export const stepsOf = (
    history: readonly HistoryMessage[],
    calls: readonly CallRecord[] = [],
    reports: readonly Report[] = []
): Step[] => {
    const parts = history.flatMap((message, at) =>
        message.parts.map((part, index) => ({
            part,
            role: message.role,
            key: `${at}.${index}`,
        }))
    );

    const results = new Map(
        parts.flatMap(({ part }) =>
            part.type === "result" && part.id !== undefined
                ? [[part.id, part] as const]
                : []
        )
    );

    const called = new Set(
        parts.flatMap(({ part }) =>
            part.type === "call" && part.id !== undefined ? [part.id] : []
        )
    );

    const records = new Map(calls.map((record) => [record.id, record]));
    // Each Report is the step of one call: the first that has its text and is not taken yet.
    const open = reports.slice();

    const call = (
        key: string,
        part: HistoryPart,
        input: string,
        result: HistoryPart | undefined
    ): Step => {
        if (part.name === REPORT_TOOL) {
            const said = reported(input);
            const at = open.findIndex((report) => report.text === said.text);
            const [report] = at < 0 ? [] : open.splice(at, 1);

            return {
                kind: "report",
                key: part.id ?? key,
                state: report?.state ?? said.state,
                text: report?.text ?? said.text,
                report,
                refused: result?.failed === true ? result.text : undefined,
            };
        }

        const record = part.id === undefined ? undefined : records.get(part.id);

        return {
            kind: "call",
            key: part.id ?? key,
            id: part.id,
            name: part.name ?? "a tool",
            input,
            output: record?.output ?? result?.text,
            state:
                record?.state ??
                (result === undefined
                    ? "running"
                    : result.failed === true
                      ? "failed"
                      : "done"),
            record,
        };
    };

    return parts.flatMap(({ part, role, key }): Step[] => {
        if (part.type === "call")
            return [
                call(
                    key,
                    part,
                    part.text,
                    part.id === undefined ? undefined : results.get(part.id)
                ),
            ];

        if (part.type === "result")
            return part.id !== undefined && called.has(part.id)
                ? []
                : [call(key, part, "", part)];

        if (part.type !== "text" || part.text.trim() === "") return [];

        if (role === "system") return [{ kind: "brief", key, text: part.text }];

        return role === "assistant"
            ? [{ kind: "said", key, text: part.text }]
            : [{ kind: "read", key, from: part.from, text: part.text }];
    });
};

/** A text of one line for the closed row of a call: its first line, cut. */
export const firstLine = (text: string, most = 96): string => {
    const line = text.trim().split("\n")[0] ?? "";

    return line.length <= most ? line : `${line.slice(0, most)}…`;
};

/** How long a call took, in words: "240 ms", "1.4 s", "3 min". Nothing for a call without both times. */
export const durationOf = (
    record: CallRecord | undefined
): string | undefined => {
    if (record?.startedAt === undefined || record.endedAt === undefined)
        return undefined;

    return took(record.endedAt - record.startedAt);
};

/** A span of milliseconds in the unit a person reads it in. */
export const took = (milliseconds: number): string => {
    const ms = Math.max(0, Math.round(milliseconds));

    if (ms < 1000) return `${ms} ms`;

    if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;

    if (ms < 3_600_000) return `${Math.round(ms / 60_000)} min`;

    return `${(ms / 3_600_000).toFixed(1)} h`;
};

/** One step as the time axis places it: a start and a length in milliseconds from the start of the trace. */
export interface Span {
    start: number;
    duration: number;
    /** The step has times of its own. One without stands where the step before it ended, with no length. */
    timed: boolean;
}

/**
 * Where each step stands in time, or nothing when the trace cannot be a waterfall: every call that ran to an end
 * must have its start and its end, and at least one call must. A call with an Approval starts when it was asked.
 */
export const spansOf = (
    steps: readonly Step[]
): ReadonlyMap<string, Span> | undefined => {
    const timed = steps.flatMap((step) => {
        if (step.kind !== "call") return [];

        const record = step.record;

        if (record?.startedAt === undefined || record.endedAt === undefined)
            return [];

        return [
            {
                key: step.key,
                from: Math.min(
                    record.startedAt,
                    record.approval?.askedAt ?? record.startedAt
                ),
                to: record.endedAt,
            },
        ];
    });

    const ran = steps.filter(
        (step) =>
            step.kind === "call" &&
            (step.state === "done" || step.state === "failed")
    );

    if (
        timed.length === 0 ||
        ran.some((step) => !timed.some((span) => span.key === step.key))
    )
        return undefined;

    const origin = Math.min(...timed.map((span) => span.from));
    const byKey = new Map(timed.map((span) => [span.key, span]));
    const spans = new Map<string, Span>();
    let cursor = 0;

    for (const step of steps) {
        const own = byKey.get(step.key);

        if (own === undefined) {
            spans.set(step.key, { start: cursor, duration: 0, timed: false });

            continue;
        }

        spans.set(step.key, {
            start: own.from - origin,
            duration: own.to - own.from,
            timed: true,
        });
        cursor = own.to - origin;
    }

    return spans;
};
