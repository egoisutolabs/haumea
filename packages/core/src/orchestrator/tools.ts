// The orchestrator's tools: record a decision on a card, list the Tickets, read a Thread. Host tools only.
import { Deferred, Effect, Schema } from "effect";
import { errorOutput, textOutput, type AgentTool } from "../agent/tool.ts";
import { describeThread, describeTickets } from "../agent/views.ts";
import { decodeAssessment } from "../assessor/assessment.ts";
import type { Store } from "../core/ports.ts";
import { DECIDE, type PendingCards } from "./cards.ts";

const DecideArgs = Schema.Struct({ card_id: Schema.String });

/** The tool that records the decision on a card that waits in `pending`. */
const decideTool = (pending: PendingCards): AgentTool => ({
    name: DECIDE,
    description:
        "Record your decision on one candidate card. Call it one time for each card, with the card's card_id.",
    parameters: {
        type: "object",
        properties: {
            card_id: {
                type: "string",
                description: "The card_id of the card, as it shows.",
            },
            decision: {
                type: "string",
                enum: ["accept", "attach", "stop", "ignore", "chat"],
            },
            title: {
                type: "string",
                description:
                    "A short title for an accepted Ticket; empty otherwise.",
            },
            scope: {
                type: "string",
                description:
                    "What the work includes, for an accept; empty otherwise.",
            },
            rules: {
                type: "array",
                items: { type: "string" },
                description: "The ids of the matched rules.",
            },
            acknowledgement: {
                type: "string",
                description: "One short sentence for an explicit accept.",
            },
            reply: {
                type: "string",
                description: "For a chat on an explicit card: a short answer.",
            },
            evidence: {
                type: "string",
                description:
                    "For an explicit accept: the person's own words that ask for the work.",
            },
            ticket_id: {
                type: "string",
                description: "The Ticket to stop or to attach to.",
            },
            reason: { type: "string" },
        },
        required: ["card_id", "decision", "reason"],
    },
    readOnlyHint: true,
    run: (args) =>
        Effect.gen(function* () {
            const id = yield* Schema.decodeUnknownEffect(DecideArgs)(args);

            const entry = pending.get(id.card_id);

            if (entry === undefined)
                return errorOutput(
                    `No card with card_id ${id.card_id} waits. It expired, or a newer card replaced it.`
                );

            const assessment = yield* decodeAssessment(args);

            yield* Deferred.succeed(entry.assessment, assessment);

            return textOutput("Recorded.");
        }).pipe(
            Effect.catch((error) =>
                Effect.succeed(
                    errorOutput(`The decision is not valid: ${String(error)}`)
                )
            )
        ),
});

/** The tool that lists the Tickets. */
const ticketsTool = (store: Store["Service"]): AgentTool => ({
    name: "orchestrator_tickets",
    description:
        "List the open Tickets and the recent ended ones, with their latest Reports.",
    parameters: { type: "object", properties: {} },
    readOnlyHint: true,
    run: () => Effect.map(describeTickets(store), textOutput),
});

/** The tool that reads one Thread. */
const threadTool = (store: Store["Service"]): AgentTool => ({
    name: "orchestrator_thread",
    description:
        "Read the recent messages of one Thread, and the host's decisions on them.",
    parameters: {
        type: "object",
        properties: { thread_key: { type: "string" } },
        required: ["thread_key"],
    },
    readOnlyHint: true,
    run: (args) =>
        Schema.decodeUnknownEffect(
            Schema.Struct({ thread_key: Schema.String })
        )(args).pipe(
            Effect.flatMap((decoded) =>
                describeThread(store, decoded.thread_key)
            ),
            Effect.map(textOutput),
            Effect.catch(() =>
                Effect.succeed(
                    errorOutput("orchestrator_thread needs a thread_key.")
                )
            )
        ),
});

/** The tools of the orchestrator's agent, in the order the model sees them. */
export const orchestratorTools = (
    pending: PendingCards,
    store: Store["Service"]
): ReadonlyArray<AgentTool> => [
    decideTool(pending),
    ticketsTool(store),
    threadTool(store),
];
