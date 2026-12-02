// What the operator's dashboard shows of the records: plain data for its pages. Nothing here changes a record.
import { Predicate } from "effect";
import type { Prompt } from "effect/ai";
import type { ApprovalRequest } from "../core/approvals.ts";
import type { ListedEffect } from "../core/effects.ts";
import { PARKED } from "../core/effects.ts";
import { waitsForPerson } from "../core/lifecycle/restart.ts";
import {
    currentAssignment,
    isOpen,
    type Ticket,
} from "../core/models/ticket.ts";
import type { Activity } from "../core/ports.ts";
import { waitingOf } from "../core/stage.ts";
import type { WaitReason } from "./person/reason.ts";

/** The most characters of one text the dashboard shows in a list, and in a history. */
const LINE_CHARS = 300;

const PART_CHARS = 6000;

const cut = (text: string, max: number): string =>
    text.length <= max
        ? text
        : `${text.slice(0, max)}… (${text.length} characters)`;

/** What a row holds beside the Ticket's own record, when its reader looked it up. */
export interface RowFacts {
    /** Why the work waits for a person, as a typed fact (`person/reason.ts`). */
    readonly reason?: WaitReason | undefined;
    /** For work that took more than one request: the words of the newest one. */
    readonly lastRequest?: string | undefined;
}

/** One Ticket in a list: who acts next, its latest Report, and what a person should check. */
export const ticketRow = (
    ticket: Ticket,
    approvals: ReadonlyArray<ApprovalRequest>,
    activity: Activity | undefined,
    facts: RowFacts = {}
) => {
    const latest = ticket.reports.at(-1);
    const assignment = currentAssignment(ticket);

    return {
        id: ticket.id,
        title: ticket.title,
        open: isOpen(ticket),
        waiting: waitingOf(ticket, approvals),
        strength: ticket.mandate.strength,
        actor: ticket.mandate.actor.name ?? ticket.mandate.actor.id,
        // The Source whose message the Mandate rests on.
        source: ticket.mandate.basis.source,
        // The person's own words that asked for the work, when a person asked.
        request:
            ticket.mandate.evidence === undefined
                ? undefined
                : cut(ticket.mandate.evidence, LINE_CHARS),
        // How many requests the work took: the messages that reached it as requests, not as context.
        requests: Math.max(
            1,
            (ticket.inputs ?? []).filter(
                (input) => input.kind === "trigger" && input.context !== true
            ).length
        ),
        lastRequest: facts.lastRequest,
        // Why it waits for a person. Absent: it waits for nobody, or its reader did not look the calls up.
        reason: facts.reason,
        threads: ticket.threads,
        started: ticket.assignments?.[0]?.createdAt,
        ended: ticket.ended,
        assignments: (ticket.assignments ?? []).length,
        assignment: assignment?.state,
        latest:
            latest === undefined
                ? undefined
                : {
                      state: latest.state,
                      at: latest.at,
                      text: cut(latest.text, LINE_CHARS),
                  },
        // Only the calls that nobody checked yet ask for a person.
        uncertain: (ticket.uncertain ?? []).filter(
            (entry) => entry.checkedAt === undefined
        ).length,
        repairs: (ticket.repairs ?? []).length,
        watches: (ticket.watches ?? []).length,
        // What the agent does at this moment, when this process runs it.
        activity,
        // Which of a person's actions the Engine would take now, by its own rules (`core/engine/people.ts`): a
        // retry needs an attempt that is blocked or failed, a status request an agent that waits.
        can: {
            retry:
                isOpen(ticket) &&
                assignment !== undefined &&
                waitsForPerson(ticket, assignment),
            status:
                isOpen(ticket) &&
                assignment?.state === "running" &&
                assignment.report?.state === "waiting",
        },
    };
};

export type TicketRow = ReturnType<typeof ticketRow>;

/** The effect queue by kind: how many wait, how many failed and wait again, how many are parked, the last error. */
export const effectSummary = (
    listed: ReadonlyArray<ListedEffect>,
    now: number
) => {
    const kinds = new Map<
        string,
        {
            waiting: number;
            failing: number;
            parked: number;
            oldestDue: number | undefined;
            lastError: string;
        }
    >();

    for (const row of listed) {
        const kind = kinds.get(row.kind) ?? {
            waiting: 0,
            failing: 0,
            parked: 0,
            oldestDue: undefined,
            lastError: "",
        };

        if (row.due === PARKED) kind.parked += 1;
        else if (row.attempts > 0) kind.failing += 1;
        else kind.waiting += 1;

        if (row.due !== PARKED && row.due <= now)
            kind.oldestDue = Math.min(kind.oldestDue ?? row.due, row.due);

        if (row.error !== "") kind.lastError = cut(row.error, LINE_CHARS);

        kinds.set(row.kind, kind);
    }

    return Object.fromEntries(kinds);
};

/** Who sent an Input, as the host's header names it (`inputText` of the executor's prompt). */
export interface Sender {
    readonly kind: "person" | "event";
    readonly name: string;
    /** The message is context for the Ticket, not a request to it. */
    readonly context: boolean;
}

/** A part of a history: a text with its sender when the host named one, a tool call, or a tool result. */
export interface HistoryPartView {
    readonly type: string;
    readonly text: string;
    readonly from?: Sender;
    readonly id?: string;
    readonly name?: string;
    readonly failed?: boolean;
}

// The header the host writes above each Input it gives an agent: `[person Ada, message teams:42]`.
const HEADER = /^\[(context, )?(person|event) (.*), message [^\]]*\]$/;

/**
 * The Inputs of one text that the host gave an agent, each with its sender and its own words. The host's header
 * line and the quote marks are for the agent: a person reads who wrote, and what. A text without a header is one
 * part as it is.
 */
export const inputParts = (text: string): ReadonlyArray<HistoryPartView> => {
    const parts: { from?: Sender; lines: string[] }[] = [];

    for (const line of text.split("\n")) {
        const header = HEADER.exec(line);

        if (header !== null) {
            parts.push({
                from: {
                    kind: header[2] === "event" ? "event" : "person",
                    name: header[3] ?? "",
                    context: header[1] !== undefined,
                },
                lines: [],
            });

            continue;
        }

        const last = parts.at(-1);

        if (last === undefined) parts.push({ lines: [line] });
        // Under a header, the sender's words are quoted line by line.
        else
            last.lines.push(
                last.from === undefined ? line : line.replace(/^> ?/, "")
            );
    }

    return parts.map((part) => {
        const body = cut(part.lines.join("\n").trim(), PART_CHARS);

        return part.from === undefined
            ? { type: "text", text: body }
            : { type: "text", text: body, from: part.from };
    });
};

/** One message of a history as a page shows it. */
export interface HistoryMessageView {
    readonly role: string;
    readonly parts: ReadonlyArray<HistoryPartView>;
}

/** One message of an agent's history, for a person to read: its role and its parts as text. */
export const messageView = (message: Prompt.Message): HistoryMessageView => {
    if (message.role === "system")
        return {
            role: message.role,
            parts: [{ type: "text", text: cut(message.content, PART_CHARS) }],
        };

    return {
        role: message.role,
        parts: message.content.flatMap(
            (part): ReadonlyArray<HistoryPartView> => {
                if (part.type === "text")
                    return message.role === "user"
                        ? inputParts(part.text)
                        : [{ type: "text", text: cut(part.text, PART_CHARS) }];

                if (part.type === "tool-call")
                    return [
                        {
                            type: "call",
                            id: part.id,
                            name: part.name,
                            text: cut(JSON.stringify(part.params), PART_CHARS),
                        },
                    ];

                if (part.type === "tool-result")
                    return [
                        {
                            type: "result",
                            id: part.id,
                            name: part.name,
                            failed: part.isFailure,
                            // The host's own first line (`[call <id>]`) pairs a result with its call for the agent.
                            text: cut(
                                (Predicate.isString(part.result)
                                    ? part.result
                                    : JSON.stringify(part.result)
                                ).replace(/^\[call [^\]]*\]\n/, ""),
                                PART_CHARS
                            ),
                        },
                    ];

                return [{ type: part.type, text: "" }];
            }
        ),
    };
};
