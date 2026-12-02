// Owns the two texts of a tool call that the host refused. The agent and a person need different words for the
// same refusal: the agent must know what to do next (report blocked, ask a person), and a person must know what
// happened and which command or page changes it. The result of the refused call carries both, the person's on a
// marked last line, so the sentence is stored with the result and anything that shows the call can read it.

/** A refusal of a tool call. */
export interface Refusal {
    /** For the agent: why the call does not run, and what to do next as an agent. */
    readonly reason: string;
    /**
     * For a person: what happened, and the command or the place of the dashboard that changes it. One line.
     * Absent when the agent's words already say all a person needs.
     */
    readonly said?: string;
}

/** What starts the line of a refused call's result that is written for a person. */
export const FOR_PERSON = "For the person: ";

/** The result of a refused call, as the agent reads it and the transcript keeps it. */
export const refusalText = (refusal: Refusal): string =>
    refusal.said === undefined
        ? refusal.reason
        : `${refusal.reason}\n${FOR_PERSON}${refusal.said}`;

/**
 * The sentence for a person in the result of a call, or nothing when the result has none. A page or a terminal
 * shows it in place of the agent's words.
 */
export const saidForPerson = (result: string): string | undefined => {
    const at = result.lastIndexOf(`\n${FOR_PERSON}`);

    if (at === -1) return undefined;

    const said = result.slice(at + 1 + FOR_PERSON.length).trim();

    return said === "" ? undefined : said;
};
