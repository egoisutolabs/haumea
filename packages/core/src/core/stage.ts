// What a Ticket waits for (fork `waitingOf`): one line, derived from the records. It changes nothing.
import type { ApprovalRequest } from "./approvals.ts";
import { overtaken } from "./lifecycle/restart.ts";
import { currentAssignment, isOpen, type Ticket } from "./models/ticket.ts";

/** Who must act next on a Ticket, and what they must do. */
export interface Waiting {
    readonly on: "person" | "worker" | "event" | "none";
    readonly action: string;
}

/**
 * What a Ticket waits for. The latest Report counts only while no Input reached its Assignment after it: an
 * Input delivered later makes the Ticket work again. `approvals` are the Approvals
 * that wait now, if the caller has them.
 */
export const waitingOf = (
    ticket: Ticket,
    approvals: ReadonlyArray<ApprovalRequest> = []
): Waiting => {
    if (!isOpen(ticket))
        return {
            on: "none",
            action: `ended ${ticket.ended?.outcome ?? ""}`.trim(),
        };

    const asked = approvals.find((request) => request.ticketId === ticket.id);

    if (asked !== undefined)
        return {
            on: "person",
            action: `approve ${asked.tool} (${asked.summary})`,
        };

    const assignment = currentAssignment(ticket);

    if (assignment === undefined || assignment.state !== "running")
        return { on: "worker", action: "start" };

    if ((ticket.undelivered ?? []).length > 0)
        return { on: "worker", action: "take the new messages" };

    const report = assignment.report;

    const superseded = report === undefined || overtaken(assignment);

    if (superseded || report.state === "progress")
        return { on: "worker", action: "work" };

    // A result that waits for its confirmation. A message that reached the worker after it comes first, above.
    if (ticket.verifying !== undefined)
        return ticket.verifying.asked === true
            ? { on: "person", action: "confirm the result" }
            : {
                  on: "event",
                  action: `confirmation on ${ticket.verifying.thread} until ${ticket.verifying.until}`,
              };

    // A Ticket that watches waits for its watch's result; one that follows, for messages there.
    const watches = ticket.watches ?? [];

    if (watches.length > 0)
        return {
            on: "event",
            action: `watch ${watches.map((watch) => `${watch.id} (${watch.note}) until ${watch.deadline}`).join("; ")}`,
        };

    const open = (ticket.follows ?? []).filter(
        (follow) => follow.closed === undefined
    );

    if (report.state === "ready" && open.length > 0)
        return {
            on: "event",
            action: `the close of ${open.map((follow) => follow.thread).join(", ")}`,
        };

    if (report.state === "blocked" || report.state === "failed")
        return {
            on: "person",
            action: `answer: ${report.text.split("\n")[0]?.slice(0, 120) ?? ""}`,
        };

    return { on: "event", action: "wait for a new message" };
};
