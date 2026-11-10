// What the operator's dashboard shows of the records: plain data for its pages. Nothing here changes a record.
import { Predicate } from "effect";
import type { Prompt } from "effect/ai";
import type { ApprovalRequest } from "../core/approvals.ts";
import type { ListedEffect } from "../core/effects.ts";
import { PARKED } from "../core/effects.ts";
import {
    currentAssignment,
    isOpen,
    type Ticket,
} from "../core/models/ticket.ts";
import type { Activity } from "../core/ports.ts";
import { waitingOf } from "../core/stage.ts";

/** The most characters of one text the dashboard shows in a list, and in a history. */
const LINE_CHARS = 300;

const PART_CHARS = 6000;

const cut = (text: string, max: number): string =>
    text.length <= max
        ? text
        : `${text.slice(0, max)}… (${text.length} characters)`;

/** One Ticket in a list: who acts next, its latest Report, and what a person should check. */
export const ticketRow = (
    ticket: Ticket,
    approvals: ReadonlyArray<ApprovalRequest>,
    activity: Activity | undefined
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

/** One message of an agent's history, for a person to read: its role and its parts as text. */
export const messageView = (message: Prompt.Message) => {
    if (message.role === "system")
        return {
            role: message.role,
            parts: [{ type: "text", text: cut(message.content, PART_CHARS) }],
        };

    return {
        role: message.role,
        parts: message.content.map((part) => {
            if (part.type === "text")
                return { type: "text", text: cut(part.text, PART_CHARS) };

            if (part.type === "tool-call")
                return {
                    type: "call",
                    id: part.id,
                    name: part.name,
                    text: cut(JSON.stringify(part.params), PART_CHARS),
                };

            if (part.type === "tool-result")
                return {
                    type: "result",
                    id: part.id,
                    name: part.name,
                    failed: part.isFailure,
                    text: cut(
                        Predicate.isString(part.result)
                            ? part.result
                            : JSON.stringify(part.result),
                        PART_CHARS
                    ),
                };

            return { type: part.type, text: "" };
        }),
    };
};
