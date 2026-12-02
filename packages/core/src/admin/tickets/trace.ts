// The trace of one Ticket as a tree of spans on one time axis: each request, under it the model turns it caused,
// under a turn its tool calls, and under a call the wait for a person's Approval as a segment of its own. Beside
// it the story of the work in one line: asked, judged, called, waited, result. A time is a recorded time; a turn
// has none of its own, so its span runs from what came before it to what came after, and says so. It only reads.
import type { Prompt } from "effect/ai";
import type { Ticket } from "../../core/models/ticket.ts";
import type { Trigger } from "../../core/models/trigger.ts";
import { turnsOf } from "../person/steps.ts";
import type { WaitReason } from "../person/reason.ts";
import type { CallRecord } from "./calls.ts";

/** The kinds of spans. A `wait` is the time a call waited for a person; a `run` is the time its tool ran. */
export type SpanKind = "request" | "turn" | "call" | "wait" | "run" | "report";

/** One span of the trace. */
export interface Span {
    readonly id: string;
    /** The span this one is under. A request has none. */
    readonly parent?: string | undefined;
    readonly kind: SpanKind;
    /** What a person reads: who asked, the turn's number, the tool's name. */
    readonly label: string;
    /** A second, quiet part of the line: the words of the request, what the agent wrote, the arguments. */
    readonly text?: string | undefined;
    /** For a call: its state (the `call` family). For a report: its state (the `report` family). */
    readonly state?: string | undefined;
    readonly startedAt?: number | undefined;
    readonly endedAt?: number | undefined;
    /** The times are not recorded for this span: they are the times of what stands around it. */
    readonly inferred?: boolean | undefined;
    /** For a call and its segments: the call, whose record the page shows beside the tree. */
    readonly callId?: string | undefined;
}

/** One stop of the story of a piece of work. */
export interface Stop {
    readonly id: "asked" | "judged" | "calls" | "waited" | "result";
    /** The stop in a word or two: "asked", "accepted", "3 calls", "waited 2 min", "completed". */
    readonly word: string;
    /** What stands under the word: who, which rule, which tool. */
    readonly detail?: string | undefined;
    readonly at?: number | undefined;
    /** How the stop reads: it went well, it needs a person, it is wrong, it runs now, or it says nothing. */
    readonly tone: "done" | "act" | "fault" | "live" | "quiet";
    /** The span the stop leads to. */
    readonly span?: string | undefined;
}

const time = (at: string | undefined): number | undefined => {
    const parsed = Date.parse(at ?? "");

    return Number.isNaN(parsed) ? undefined : parsed;
};

const TEXT_CHARS = 200;

/** The host's tool that records a Report. */
const REPORT_TOOL = "haumea_report";

const short = (text: string): string =>
    text.length <= TEXT_CHARS ? text : `${text.slice(0, TEXT_CHARS)}…`;

/** How long a span of time is, in words: "40 s", "12 min", "3 h". */
const span = (milliseconds: number): string => {
    const seconds = Math.max(0, Math.round(milliseconds / 1000));

    if (seconds < 1) return `${Math.max(0, Math.round(milliseconds))} ms`;

    if (seconds < 90) return `${seconds} s`;

    if (seconds < 5400) return `${Math.round(seconds / 60)} min`;

    return `${Math.round(seconds / 3600)} h`;
};

/** The spans of the calls of one turn: each call, with its wait for a person and its run under it. */
const callSpans = (
    parent: string,
    calls: ReadonlyArray<CallRecord>
): ReadonlyArray<Span> =>
    calls.flatMap((call): Span[] => {
        const asked = call.approval?.askedAt;
        const answered = call.approval?.settledAt;
        const start = asked ?? call.startedAt;

        const end =
            call.endedAt ?? (asked === undefined ? undefined : answered);

        const id = `call:${call.id}`;

        const own: Span = {
            id,
            parent,
            kind: "call",
            label: call.tool,
            text: short(call.input),
            state: call.state,
            callId: call.id,
            startedAt: start,
            endedAt: end,
        };

        // Without an Approval a call is one bar: its segments would repeat it.
        if (asked === undefined) return [own];

        return [
            own,
            {
                id: `wait:${call.id}`,
                parent: id,
                kind: "wait",
                label:
                    call.approval?.state === "pending"
                        ? "waits for a person"
                        : "waited for a person",
                state: call.approval?.state ?? "pending",
                callId: call.id,
                startedAt: asked,
                endedAt: answered,
            },
            ...(call.startedAt === undefined
                ? []
                : [
                      {
                          id: `run:${call.id}`,
                          parent: id,
                          kind: "run" as const,
                          label: "the tool ran",
                          state: call.state,
                          callId: call.id,
                          startedAt: call.startedAt,
                          endedAt: call.endedAt,
                      },
                  ]),
        ];
    });

/**
 * The trace of `ticket`: its requests in their order, each with the turns that followed it. `triggers` are the
 * messages of its Inputs, `calls` the records of the calls of `transcript`.
 */
export const traceOf = (
    ticket: Ticket,
    triggers: ReadonlyArray<Trigger>,
    transcript: ReadonlyArray<Prompt.Message>,
    calls: ReadonlyArray<CallRecord>
): ReadonlyArray<Span> => {
    const texts = new Map(triggers.map((trigger) => [trigger.id, trigger]));
    const byCall = new Map(calls.map((call) => [call.id, call]));
    const turns = turnsOf(transcript);

    const requests = (ticket.inputs ?? []).filter(
        (input) => input.kind === "trigger"
    );

    const spans: Span[] = [];

    requests.forEach((input, index) => {
        const trigger = texts.get(input.id);
        const at = time(input.at);
        const id = `request:${input.id}`;

        const own = turns.filter(
            (turn) =>
                turn.messageId === input.id ||
                // A turn the host named no message for belongs to the first request.
                (turn.messageId === undefined && index === 0)
        );

        const reports = ticket.reports.filter((report) => {
            const made = time(report.at) ?? 0;
            const next = time(requests[index + 1]?.at);

            return made >= (at ?? 0) && (next === undefined || made < next);
        });

        const children: Span[] = [];
        // Where the next turn starts: at the request, then at the end of what came before it.
        let cursor = at;
        // The Reports of this request, in the order the turns made them.
        let made = 0;

        for (const turn of own) {
            const turnId = `turn:${turn.number}`;

            const spansOfTurn = callSpans(
                turnId,
                turn.callIds.flatMap((callId) => byCall.get(callId) ?? [])
            );

            const first = spansOfTurn.find((entry) => entry.kind === "call");
            const ends = spansOfTurn.flatMap((entry) => entry.endedAt ?? []);

            // A turn that reported ends when its Report was recorded.
            const reported = turn.host.includes(REPORT_TOOL)
                ? time(reports[made]?.at)
                : undefined;

            if (turn.host.includes(REPORT_TOOL)) made += 1;

            const last =
                ends.length === 0 ? reported : Math.max(...ends, reported ?? 0);

            children.push(
                {
                    id: turnId,
                    parent: id,
                    kind: "turn",
                    label: `Turn ${turn.number}`,
                    text: turn.said === "" ? undefined : short(turn.said),
                    startedAt: cursor,
                    // A turn with nothing recorded after it has no length: it ends where it starts.
                    endedAt: last ?? first?.startedAt ?? cursor,
                    inferred: true,
                },
                ...spansOfTurn
            );

            cursor = last ?? first?.startedAt ?? cursor;
        }

        const told = reports.map((report, order): Span => ({
            id: `report:${index}:${order}`,
            parent: id,
            kind: "report",
            label: "The agent reported",
            text: short(report.text),
            state: report.state,
            startedAt: time(report.at),
            endedAt: time(report.at),
        }));

        const ends = [...children, ...told].flatMap(
            (entry) => entry.endedAt ?? entry.startedAt ?? []
        );

        spans.push(
            {
                id,
                kind: "request",
                label:
                    trigger === undefined
                        ? "A message"
                        : `${trigger.actor.name ?? trigger.actor.id} ${trigger.actor.human ? "asked" : "sent an event"}`,
                text: trigger === undefined ? undefined : short(trigger.text),
                startedAt: at,
                endedAt: ends.length === 0 ? undefined : Math.max(...ends),
            },
            ...children,
            ...told
        );
    });

    return spans;
};

/**
 * The story of the work in one line. `judged` is the Decision that opened it, in a word with its basis; `reason`
 * is why it waits for a person now, when it does.
 */
export const storyOf = (
    ticket: Ticket,
    calls: ReadonlyArray<CallRecord>,
    judged: {
        readonly word: string;
        readonly detail?: string | undefined;
        readonly at?: number | undefined;
    },
    reason: WaitReason | undefined
): ReadonlyArray<Stop> => {
    const who = ticket.mandate.actor.name ?? ticket.mandate.actor.id;
    const started = time(ticket.assignments?.[0]?.createdAt);
    const asked = calls.filter((call) => call.approval !== undefined);

    const waited = asked.reduce(
        (sum, call) =>
            sum +
            Math.max(
                0,
                (call.approval?.settledAt ?? call.approval?.askedAt ?? 0) -
                    (call.approval?.askedAt ?? 0)
            ),
        0
    );

    const failed = calls.filter((call) => call.state === "failed").length;
    const pending = asked.some((call) => call.approval?.state === "pending");
    const latest = ticket.reports.at(-1);

    const result: Stop =
        ticket.ended !== undefined
            ? {
                  id: "result",
                  word: ticket.ended.outcome,
                  detail: `by the ${ticket.ended.by}`,
                  tone:
                      ticket.ended.outcome === "failed"
                          ? "fault"
                          : ticket.ended.outcome === "completed"
                            ? "done"
                            : "quiet",
                  at: time(ticket.ended.at),
              }
            : reason !== undefined
              ? {
                    id: "result",
                    word:
                        reason.group === "failed"
                            ? "failed"
                            : reason.kind === "denied-by-person"
                              ? "denied"
                              : "needs you",
                    tone: reason.group === "failed" ? "fault" : "act",
                    at: reason.since,
                }
              : {
                    id: "result",
                    word:
                        latest?.state === "ready"
                            ? "result, waits"
                            : "agent works",
                    tone: latest?.state === "ready" ? "quiet" : "live",
                };

    return [
        {
            id: "asked" as const,
            word:
                ticket.mandate.strength === "explicit"
                    ? "asked"
                    : "started by haumea",
            detail: `${who} · ${ticket.mandate.basis.source}`,
            tone: "done" as const,
            at: started,
        },
        { id: "judged" as const, tone: "done" as const, ...judged },
        ...(calls.length === 0
            ? []
            : [
                  {
                      id: "calls" as const,
                      word: `${calls.length} call${calls.length === 1 ? "" : "s"}`,
                      detail:
                          failed > 0
                              ? `${failed} failed`
                              : [...new Set(calls.map((call) => call.tool))]
                                    .slice(0, 2)
                                    .join(", "),
                      tone: failed > 0 ? ("fault" as const) : ("done" as const),
                      span: `call:${calls[0]?.id ?? ""}`,
                  },
              ]),
        ...(asked.length === 0
            ? []
            : [
                  {
                      id: "waited" as const,
                      word: pending
                          ? "waits for a person"
                          : `${asked.length} approval${asked.length === 1 ? "" : "s"}, ${span(waited)}`,
                      detail: pending
                          ? undefined
                          : [
                                ...new Set(
                                    asked.flatMap(
                                        (call) => call.approval?.by ?? []
                                    )
                                ),
                            ].join(", ") || undefined,
                      tone: pending ? ("act" as const) : ("done" as const),
                      span: `wait:${asked[0]?.id ?? ""}`,
                  },
              ]),
        // Work that waits for an Approval says so in its stop of the wait: a second stop would repeat it.
        ...(pending && ticket.ended === undefined ? [] : [result]),
    ];
};
