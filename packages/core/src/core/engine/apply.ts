// The interpreter of lifecycle steps: it saves a step's Ticket and does the work the step owes (launches, deliveries,
// stops, timers) through the ports, in the caller's transaction.
import { Effect } from "effect";
import { Step, Work } from "../lifecycle/step.ts";
import type { EngineDeps } from "./part.ts";
import { cancelTimer, setTimer, TicketTimers } from "./timers.ts";

/**
 * Save the Ticket of a lifecycle step and do the follow-up work it owes, in the caller's transaction: the
 * only place a step's effects happen. Answers the saved Ticket, or `undefined` when the step was refused.
 */
export const stepInterpreter =
    ({
        store,
        timers,
        executor,
    }: Pick<EngineDeps, "store" | "timers" | "executor">) =>
    (step: Step) =>
        Effect.gen(function* () {
            if (!Step.$is("Next")(step)) return undefined;

            const ticket = step.ticket;
            const id = ticket.id;

            yield* store.saveTicket(ticket);
            yield* Effect.forEach(
                step.work,
                Work.$match({
                    Start: ({ assignment }) =>
                        executor.start(ticket, assignment),
                    Deliver: ({ assignment }) =>
                        executor.deliver(ticket, assignment),
                    Stop: ({ assignment, reason }) =>
                        executor.stop(ticket, assignment, reason),
                    ScheduleWait: ({ due, since }) =>
                        setTimer(
                            timers,
                            TicketTimers.verify,
                            [id],
                            { ticketId: id, since },
                            due
                        ),
                    CancelWait: () =>
                        cancelTimer(timers, TicketTimers.verify, [id]),
                    ArmWatch: ({ watchId, due }) =>
                        setTimer(
                            timers,
                            TicketTimers.watch,
                            [id, watchId],
                            { ticketId: id, watchId },
                            due
                        ),
                    DropWatch: ({ watchId }) =>
                        cancelTimer(timers, TicketTimers.watch, [id, watchId]),
                }),
                { discard: true }
            );

            return ticket;
        });
