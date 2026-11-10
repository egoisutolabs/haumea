// The candidate card: what the model reads of one candidate, as bounded facts with the sender's words quoted.
import type { Candidate } from "../core/ports.ts";
import { label, quoted } from "../core/quote.ts";

/** Render a candidate as bounded facts for the model. */
export const candidateCard = (
    candidate: Candidate,
    systems: string
): string => {
    // The rules the model may match: the enabled ones, narrowed by the `when` filters when they could tell.
    const rules = candidate.policy.rules.filter(
        (rule) =>
            rule.enabled &&
            (candidate.rules === undefined || candidate.rules.includes(rule.id))
    );

    const tickets = candidate.tickets.map(
        (ticket) =>
            `- ${ticket.id} "${ticket.title}" ${ticket.ended === undefined ? "open" : "ended"}`
    );

    const ruleLines = rules.map((rule) => `- ${rule.id}: ${rule.instruction}`);

    const sender = label(
        candidate.trigger.actor.name ?? candidate.trigger.actor.id
    );

    const handedBack = candidate.handedBack.map(
        (entry) =>
            `- message ${entry.triggerId}, by ${entry.ticketId}: ${entry.reason}`
    );

    const earlier = candidate.batch
        .filter((trigger) => trigger.id !== candidate.trigger.id)
        .map(
            (trigger) =>
                `- ${label(trigger.actor.name ?? trigger.actor.id)}:\n${quoted(trigger.text.slice(0, 1000))}`
        );

    return [
        `Strength: ${candidate.strength}`,
        `From: ${sender} (source ${candidate.trigger.source})`,
        `Thread: ${candidate.thread.key}`,
        // The sender wrote only the quoted lines; every other line of the card is the host's.
        `Message:\n${quoted(candidate.trigger.text.slice(0, 4000))}`,
        earlier.length > 0
            ? `Earlier messages of the same batch, oldest first (they came during one Eval; judge them together):\n${earlier.join("\n")}`
            : "",
        handedBack.length > 0
            ? `Handed back by Tickets (a Ticket never gets back what it handed back):\n${handedBack.join("\n")}`
            : "",
        `Tickets on this thread:\n${tickets.join("\n") || "none"}`,
        `Enabled rules:\n${ruleLines.join("\n") || "none"}`,
        systems,
    ].join("\n\n");
};
