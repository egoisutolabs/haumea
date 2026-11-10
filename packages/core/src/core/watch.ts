// The stall watch: one short notice when open work makes no progress. It reads the records and
// the live sessions, and writes only to the outbox; it never changes a Ticket.
import { Clock, Duration, Effect } from "effect";
import { currentAssignment, isOpen, type Ticket } from "./models/ticket.ts";
import { Executor, Outbox, Store } from "./ports.ts";

/** A working agent with no progress for this long gets a notice. */
export const STALL_AFTER = Duration.minutes(15);

/** A tool call that runs for this long is hung. */
export const HUNG_AFTER = Duration.hours(1);

/** A launch that waits for a worker slot this long gets a notice. */
export const QUEUED_AFTER = Duration.minutes(30);

/** One finding of the watch: the message id makes it go out one time for each point of progress. */
export interface Stall {
    readonly id: string;
    readonly text: string;
}

const minutes = (millis: number): number => Math.floor(millis / 60_000);

/** The stall of one open Ticket at `now`, if any. */
export const stallOf = (
    ticket: Ticket,
    activity:
        | {
              readonly assignmentId: string;
              readonly running: boolean;
              readonly lastProgressAt: number;
              readonly tool?: { readonly name: string; readonly since: number };
          }
        | undefined,
    now: number
): Stall | undefined => {
    const assignment = currentAssignment(ticket);

    if (!isOpen(ticket) || assignment === undefined) return undefined;

    if (assignment.state === "pending") {
        const waited = now - Date.parse(assignment.createdAt);

        return waited < Duration.toMillis(QUEUED_AFTER)
            ? undefined
            : {
                  id: `stall:${ticket.id}:${assignment.id}:queued`,
                  text: `"${ticket.title}" waits to start for ${minutes(waited)} minutes. No worker is free.`,
              };
    }

    if (
        assignment.state !== "running" ||
        activity === undefined ||
        activity.assignmentId !== assignment.id ||
        !activity.running
    )
        return undefined;

    if (activity.tool !== undefined) {
        const ran = now - activity.tool.since;

        return ran < Duration.toMillis(HUNG_AFTER)
            ? undefined
            : {
                  id: `stall:${ticket.id}:${assignment.id}:tool:${activity.tool.since}`,
                  text: `"${ticket.title}": the call ${activity.tool.name} runs for ${minutes(ran)} minutes. It can be hung.`,
              };
    }

    const quiet = now - activity.lastProgressAt;

    return quiet < Duration.toMillis(STALL_AFTER)
        ? undefined
        : {
              id: `stall:${ticket.id}:${assignment.id}:quiet:${activity.lastProgressAt}`,
              text: `"${ticket.title}" made no progress for ${minutes(quiet)} minutes.`,
          };
};

/** One pass of the watch over the open Tickets. */
export const watchPass = Effect.gen(function* () {
    const store = yield* Store;
    const executor = yield* Executor;
    const outbox = yield* Outbox;
    const now = yield* Clock.currentTimeMillis;

    for (const ticket of yield* store.openTickets) {
        const stall = stallOf(ticket, yield* executor.activity(ticket.id), now);

        if (stall === undefined) continue;

        yield* Effect.forEach(
            ticket.channels,
            (channel, index) =>
                outbox.send({
                    id: `${stall.id}:${index}`,
                    channel,
                    text: stall.text,
                    purpose: "attention",
                    ticketId: ticket.id,
                }),
            { discard: true }
        );
    }
});
