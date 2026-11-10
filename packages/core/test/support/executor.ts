// A recording Executor for Engine tests. Each call gets the Ticket's Inputs that no earlier call gave, as a launch or
// a delivery would. Nothing runs: the test sees what the Engine queued.
import { Effect, Layer } from "effect";
import type { Ticket, TicketInput } from "../../src/core/models/ticket.ts";
import type { Owed } from "../../src/core/lifecycle/restart.ts";
import { Executor, type Activity } from "../../src/core/ports.ts";

export interface ExecutorHooks {
    readonly start?: (
        ticket: Ticket,
        inputs: ReadonlyArray<TicketInput>
    ) => Effect.Effect<void>;
    readonly deliver?: (
        ticket: Ticket,
        inputs: ReadonlyArray<TicketInput>
    ) => Effect.Effect<void>;
    readonly unread?: (
        ticketId: string
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly activity?: (
        ticketId: string
    ) => Effect.Effect<Activity | undefined>;
    /**
     * By default the truth of a fake that queues and never runs: a launch it was asked for, and a delivery it was
     * asked for (a launch delivers too), stay held. Nothing else is.
     */
    readonly holds?: (
        ticketId: string,
        assignmentId: string
    ) => Effect.Effect<Owed>;
}

export const recordingExecutor = (hooks: ExecutorHooks) =>
    Layer.sync(Executor, () => {
        const seen = new Map<string, Set<string>>();
        const launched = new Set<string>();
        const delivering = new Set<string>();

        const fresh = (ticket: Ticket) => {
            const given = seen.get(ticket.id) ?? new Set<string>();
            const waiting = new Set(ticket.undelivered ?? []);

            const inputs = (ticket.inputs ?? []).filter(
                (input) => waiting.has(input.id) && !given.has(input.id)
            );

            for (const input of inputs) given.add(input.id);

            seen.set(ticket.id, given);

            return inputs;
        };

        return {
            start: (ticket, assignment) => {
                launched.add(assignment.id);

                return hooks.start?.(ticket, fresh(ticket)) ?? Effect.void;
            },
            deliver: (ticket) => {
                delivering.add(ticket.id);

                return hooks.deliver?.(ticket, fresh(ticket)) ?? Effect.void;
            },
            stop: () => Effect.void,
            unread: (ticketId) =>
                hooks.unread?.(ticketId) ?? Effect.succeed([]),
            activity: (ticketId) =>
                hooks.activity?.(ticketId) ?? Effect.succeed(undefined),
            holds: (ticketId, assignmentId) =>
                hooks.holds?.(ticketId, assignmentId) ??
                Effect.succeed({
                    launch: launched.has(assignmentId),
                    delivery:
                        delivering.has(ticketId) || launched.has(assignmentId),
                }),
        };
    });
