// The structured data of a Ticket's tool results, for the dashboard's Ticket history: what a tool answered next
// to its text (`data`), by call id. A person reads it; the model never did, and no rule of the host reads it.
import { Effect, type Schema } from "effect";
import type { Prompt } from "effect/ai";
import type { Journal } from "../agent/journal.ts";

/**
 * The `data` of the tool results in the shown history, by call id. Only a call of this Ticket whose outcome has
 * data is in the answer. Each value passed the tool's bound and its plugin's redactor before it was stored.
 */
export const resultData = (
    journal: Journal["Service"],
    ticketId: string,
    history: ReadonlyArray<Prompt.Message>
) =>
    Effect.gen(function* () {
        const ids = new Set(
            history.flatMap((message) =>
                message.role === "tool"
                    ? message.content.flatMap((part) =>
                          part.type === "tool-result" ? [part.id] : []
                      )
                    : []
            )
        );

        const found: Record<string, Schema.Json> = {};

        for (const id of ids) {
            const outcome = yield* journal.outcome(id);

            if (outcome?.data === undefined) continue;

            const intent = yield* journal.intent(id);

            if (intent?.ticketId === ticketId) found[id] = outcome.data;
        }

        return found;
    });
