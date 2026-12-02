// Stop a runaway loop: refuse a tool after a number of calls in one Ticket.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function rateLimit(haumea) {
    return haumea.configure({
        settings: haumea.Settings()(
            "rate-limit",
            Schema.Struct({
                limit: Schema.Number.check(
                    Schema.isInt(),
                    Schema.isGreaterThan(0)
                ),
            })
        ),
        // { "limit": 20 } lets each tool be called 20 times in each Ticket.
        make: ({ limit }) => {
            // Calls by Ticket, then by tool. The counts live in this process: a restart starts them at zero.
            /** @type {Map<string, Map<string, number>>} */
            const tickets = new Map();

            return {
                hooks: haumea.hooks({
                    toolCall: ({ ticket, call }) =>
                        Effect.sync(() => {
                            const counts = tickets.get(ticket.id) ?? new Map();
                            const count = counts.get(call.tool) ?? 0;

                            if (count >= limit)
                                return {
                                    deny: `${call.tool} reached its limit of ${limit} calls in this Ticket. Report what you found.`,
                                };

                            tickets.set(
                                ticket.id,
                                counts.set(call.tool, count + 1)
                            );
                        }),
                    // Forget an ended Ticket. A notice can be dropped, so this only saves memory.
                    activity: (entry) =>
                        Effect.sync(() => {
                            if (entry.kind === "ended" && entry.ticketId)
                                tickets.delete(entry.ticketId);
                        }),
                }),
            };
        },
    });
}
