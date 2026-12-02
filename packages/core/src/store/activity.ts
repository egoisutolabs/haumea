// Owns activity timestamps and ordering shared by the Store adapters.
import { Buffer } from "node:buffer";
import type { Ticket } from "../core/models/ticket.ts";

/** Order activity by ascending time, then the UTF-8 bytes of its id, as SQLite BINARY does. */
export const compareActivity = (
    left: { readonly at: number; readonly id: string },
    right: { readonly at: number; readonly id: string }
): number =>
    left.at - right.at ||
    Buffer.compare(Buffer.from(left.id), Buffer.from(right.id));

/**
 * Order a list a person reads: the newest activity first, then the UTF-8 bytes of the id. The order of
 * `Store.endedPage`, the same in both adapters.
 */
export const compareNewestFirst = (
    left: { readonly at: number; readonly id: string },
    right: { readonly at: number; readonly id: string }
): number =>
    right.at - left.at ||
    Buffer.compare(Buffer.from(left.id), Buffer.from(right.id));

const time = (at: string | undefined): number =>
    at === undefined ? 0 : Date.parse(at) || 0;

/** When a Ticket was opened: the time of its first Assignment, which an accept creates with it. */
export const ticketOpenedAt = (ticket: Ticket): number =>
    time(ticket.assignments?.[0]?.createdAt);

/** The newest activity time of a Ticket: its opening, a Report, a call with an unknown outcome, or its end. */
export const ticketActivityAt = (ticket: Ticket): number =>
    Math.max(
        ticketOpenedAt(ticket),
        time(ticket.ended?.at),
        ...ticket.reports.map((report) => time(report.at)),
        ...(ticket.uncertain ?? []).map((call) => time(call.at))
    );
