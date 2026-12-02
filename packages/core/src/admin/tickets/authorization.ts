// Why a Ticket was allowed to exist, for its page: what its Mandate rests on in a sentence, the Policy it was
// accepted under, what the model said (labeled as the model's), and the Decisions about the Ticket itself apart
// from the other Decisions of its Threads. It only reads.
import type { Decision } from "../../core/models/decision.ts";
import type { Ticket } from "../../core/models/ticket.ts";

/** A Decision with its reason as a person reads it (`decisionView`). */
type Said = Decision & { readonly said: string };

export interface Authorization {
    /** Why the work was allowed, in one or two sentences. */
    readonly said: string;
    /** The version of the Policy the work was accepted under, and whether that Policy is still in force. */
    readonly policyVersion: string;
    readonly current: boolean;
    /** The ids of the work rules that matched, for work haumea started by itself. */
    readonly rules: ReadonlyArray<string>;
    /** What the model said when it judged the message that opened the work. The Policy decided; this explains. */
    readonly assessment?: string | undefined;
    /** The Decisions that opened this Ticket or added a message to it. */
    readonly own: ReadonlyArray<Said>;
    /** The other Decisions of the Ticket's Threads: about other messages, not about this work. */
    readonly related: ReadonlyArray<Said>;
}

/** How the gate let the message in, as the middle of a sentence. */
const admitted = (ticket: Ticket): string => {
    const { basis, actor } = ticket.mandate;
    const who = actor.name ?? actor.id;

    if (basis.via === "addressed")
        return `${who} addressed haumea on ${basis.source}`;

    if (basis.via === "followup")
        return `${who} wrote again on ${basis.source}, in a conversation where haumea already worked`;

    if (basis.via === "bot")
        return `${who} is on the bots list of ${basis.source}`;

    return `the admission table of ${basis.source} takes such messages (row ${basis.row})`;
};

const sentence = (ticket: Ticket): string => {
    const { mandate } = ticket;
    const who = mandate.actor.name ?? mandate.actor.id;

    if (mandate.strength === "explicit")
        return `${who} asked for this work: ${admitted(ticket)}, and the Policy lets them ask. A person's request needs no work rule.`;

    const rules =
        mandate.rules.length === 0
            ? "the Policy's accept mode let it"
            : `the work rule${mandate.rules.length === 1 ? "" : "s"} ${mandate.rules.join(", ")} matched`;

    return `haumea started this work by itself from a message of ${who}: ${admitted(ticket)}, and ${rules}. Nobody asked for it in words.`;
};

/**
 * The authorization of `ticket`. `decisions` are the Decisions of its Threads, `currentVersion` the version of the
 * Policy in force now.
 */
export const authorizationOf = (
    ticket: Ticket,
    decisions: ReadonlyArray<Said>,
    currentVersion: string
): Authorization => {
    const own = decisions.filter((decision) => decision.ticketId === ticket.id);
    const opened = own.find((decision) => decision.kind === "accept");

    // The reason of an accept is the assessor's own; when the Policy decided otherwise it is kept apart.
    const assessment = opened?.assessed?.reason ?? opened?.reason;

    return {
        said: sentence(ticket),
        policyVersion: ticket.mandate.policyVersion,
        current: ticket.mandate.policyVersion === currentVersion,
        rules: ticket.mandate.rules,
        assessment: assessment || undefined,
        own,
        related: decisions.filter(
            (decision) => decision.ticketId !== ticket.id
        ),
    };
};
