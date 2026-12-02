// What a piece of work needs from a person now, in full: an Approval of one call, an answer to the agent's
// question, or the confirmation of a result. The Overview, the page of the work and Ask show the same entry, so
// a person reads the whole question and answers it where they stand. Nothing here decides or grants anything.
import type { ApprovalRequest } from "../../core/approvals.ts";
import { currentAssignment, type Ticket } from "../../core/models/ticket.ts";
import { waitingOf } from "../../core/stage.ts";
import { type ApprovalView, approvalView } from "../inbox.ts";
import type { WaitReason } from "./reason.ts";

/** The most characters of one question in an answer. A Report is shorter; this bounds a broken one. */
const TEXT_CHARS = 8000;

interface Asked {
    readonly ticketId: string;
    /** The title of the work. */
    readonly title: string;
    /**
     * The conversation of Ask that the work belongs to. The dashboard sends an answer only there
     * (`POST /api/ticket/answer`). Absent: the work was asked for elsewhere, and is answered there.
     */
    readonly conversation?: string;
    /** The Sources of the other conversations of the work. */
    readonly elsewhere: ReadonlyArray<string>;
    /**
     * Why the work waits, as a typed fact with its sentence, its age and its actions (`reason.ts`). Absent when
     * the caller did not look the work's calls up.
     */
    readonly reason?: WaitReason;
}

/** What one piece of work needs from a person. `key` names this one need: a later need of the Ticket has another. */
export type Need = Asked &
    (
        | {
              readonly kind: "approval";
              readonly key: string;
              readonly approval: ApprovalView;
          }
        | {
              /** The agent stopped and asks: its `blocked` or `failed` Report, whole. */
              readonly kind: "question";
              readonly key: string;
              readonly text: string;
              /** The agent said that it failed, not that it needs something. */
              readonly failed: boolean;
              readonly at: string;
          }
        | {
              /** No event confirmed a result in time: a person says whether it holds. */
              readonly kind: "confirm";
              readonly key: string;
              /** The result that waits, whole. */
              readonly text: string;
              /** What a person is asked, as a sentence. */
              readonly asks: string;
              readonly at: string;
          }
    );

const cut = (text: string): string =>
    text.length <= TEXT_CHARS ? text : `${text.slice(0, TEXT_CHARS)}…`;

/**
 * What the Ticket needs from a person now, or nothing when it waits for nobody. It follows `waitingOf`, the one
 * rule of who acts next: an Approval comes first, then the confirmation of a result, then the agent's question.
 * `console` is the id of the console Source, when the config has one.
 */
export const needOf = (
    ticket: Ticket,
    pending: ReadonlyArray<ApprovalRequest>,
    console: string | undefined,
    /** What the caller looked up: why the work waits, and its Approval in full. */
    found: {
        readonly reason?: WaitReason | undefined;
        readonly approval?: ApprovalView | undefined;
    } = {}
): Need | undefined => {
    if (waitingOf(ticket, pending).on !== "person") return undefined;

    const here = ticket.channels.find((channel) => channel.source === console);

    const work = {
        ticketId: ticket.id,
        title: ticket.title,
        elsewhere: [
            ...new Set(
                ticket.channels
                    .filter((channel) => channel.source !== console)
                    .map((channel) => channel.source)
            ),
        ],
    };

    const placed: Asked =
        here === undefined ? work : { ...work, conversation: here.address };

    const asked: Asked =
        found.reason === undefined
            ? placed
            : { ...placed, reason: found.reason };

    const request = pending.find((entry) => entry.ticketId === ticket.id);

    if (request !== undefined)
        return {
            ...asked,
            kind: "approval",
            key: request.id,
            approval: found.approval ?? approvalView(request, console),
        };

    const report = currentAssignment(ticket)?.report;

    if (report === undefined) return undefined;

    if (ticket.verifying?.asked === true)
        return {
            ...asked,
            kind: "confirm",
            key: `${ticket.id}:confirm:${ticket.verifying.since}`,
            text: cut(report.text),
            asks: `${ticket.verifying.thread} did not confirm this result in time. Is it fixed?`,
            at: ticket.verifying.until,
        };

    return {
        ...asked,
        kind: "question",
        key: `${ticket.id}:question:${report.at}`,
        text: cut(report.text),
        failed: report.state === "failed",
        at: report.at,
    };
};

/** The needs of some Tickets, in their order: one entry for each Ticket that waits for a person. */
export const needsOf = (
    tickets: ReadonlyArray<Ticket>,
    pending: ReadonlyArray<ApprovalRequest>,
    console: string | undefined
): ReadonlyArray<Need> =>
    tickets.flatMap((ticket) => {
        const need = needOf(ticket, pending, console);

        return need === undefined ? [] : [need];
    });
