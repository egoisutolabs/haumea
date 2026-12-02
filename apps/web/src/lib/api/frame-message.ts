// Owns the one message the dashboard posts to a plugin's frame, and how it is cut from the dashboard's own reads.
import { type Overview } from "@/lib/api/overview";
import { type TicketRow } from "@/lib/api/tickets";

/** A dashboard view that a frame block can name in `data`. */
export type FrameViewName = "overview" | "tickets" | "health";

/**
 * The page's theme, so a frame can look like the page around it: whether the page is light or dark, and the
 * values of its colors and fonts as CSS texts (`oklch(0.21 0.01 240)`, a font list). A value the page could not
 * read is an empty text: a frame keeps its own default then.
 */
export interface FrameTheme {
    scheme: "light" | "dark";
    canvas?: string;
    surface?: string;
    sunken?: string;
    ink?: string;
    ink2?: string;
    ink3?: string;
    line?: string;
    signal?: string;
    fault?: string;
    fontSans?: string;
    fontMono?: string;
}

/**
 * The whole contract of the channel. `data` holds exactly the views the block named. It holds no message
 * texts, no tool arguments and nothing of the Policy. A change that removes or renames a field gets a new
 * `version`.
 */
export interface FrameMessage {
    type: "haumea:data";
    version: 1;
    /** The page's theme. Every frame gets it, also one that named no view: it is no state of haumea. */
    theme?: FrameTheme;
    data: {
        /** How many Tickets are open, wait on a person, a worker or an event, and have ended. */
        overview?: {
            open: number;
            person: number;
            worker: number;
            event: number;
            ended: number;
        };
        /** The open Tickets. `state` is who the Ticket waits on, or `ended`. `updatedAt` is an ISO time or "". */
        tickets?: {
            id: string;
            title: string;
            state: "person" | "worker" | "event" | "none" | "ended";
            source: string;
            updatedAt: string;
        }[];
        /** Each background loop and its state. */
        health?: { name: string; state: "ok" | "degraded" | "error" }[];
    };
}

/** What the page has read so far. A read that did not answer yet is absent. */
export interface FrameReads {
    overview?: Overview | undefined;
    tickets?: TicketRow[] | undefined;
}

// A Thread's key starts with the id of its Source: `ops:room-1` came from the Source `ops`.
const sourceOf = (row: TicketRow): string =>
    (row.threads[0] ?? "").split(":")[0] ?? "";

const ticketOf = (row: TicketRow) => ({
    id: row.id,
    title: row.title,
    state: row.open ? row.waiting.on : ("ended" as const),
    source: sourceOf(row),
    updatedAt: row.ended?.at ?? row.latest?.at ?? row.started ?? "",
});

/** Whether the page needs the overview read for these views. Health is a part of that read. */
export const needsOverview = (views: readonly FrameViewName[]): boolean =>
    views.includes("overview") || views.includes("health");

/**
 * Make the message for a frame that named `views`, or nothing while a read it needs did not answer. Each field
 * is copied by name: a new field of a dashboard read never reaches a frame by accident. A frame that named no
 * view gets the theme with an empty `data`.
 */
export const frameMessage = (
    views: readonly FrameViewName[],
    reads: FrameReads,
    theme?: FrameTheme
): FrameMessage | undefined => {
    const { overview, tickets } = reads;

    if (needsOverview(views) && overview === undefined) return undefined;

    if (views.includes("tickets") && tickets === undefined) return undefined;

    const data: FrameMessage["data"] = {};

    if (views.includes("overview") && overview !== undefined) {
        const { open, person, worker, event, ended } = overview.counts;
        data.overview = { open, person, worker, event, ended };
    }

    if (views.includes("tickets") && tickets !== undefined)
        data.tickets = tickets.map(ticketOf);

    if (views.includes("health") && overview !== undefined)
        data.health = Object.entries(overview.health).map(([name, loop]) => ({
            name,
            state: loop.state,
        }));

    return theme === undefined
        ? { type: "haumea:data", version: 1, data }
        : { type: "haumea:data", version: 1, theme, data };
};
