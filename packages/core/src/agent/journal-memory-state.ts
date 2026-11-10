// The state of the Journal in memory, and its changes that are more than one field: taking Inputs, clearing a Ticket.
import type { Prompt } from "effect/ai";
import type { CallIntent, InboxEntry } from "./journal.ts";
import type { ToolOutput } from "./tool.ts";

export interface MemoryState {
    readonly transcripts: ReadonlyMap<string, ReadonlyArray<Prompt.Message>>;
    readonly intents: ReadonlyMap<string, CallIntent>;
    readonly outcomes: ReadonlyMap<string, ToolOutput>;
    readonly inputs: ReadonlyMap<
        string,
        InboxEntry & { readonly taken: boolean }
    >;
}

/** The inbox with the given Inputs of a Ticket marked as taken. */
export const taking = (
    inputs: MemoryState["inputs"],
    ticketId: string,
    inputIds: ReadonlyArray<string>
): MemoryState["inputs"] => {
    const next = new Map(inputs);

    for (const id of inputIds) {
        const entry = next.get(inputKey(ticketId, id));

        if (entry !== undefined)
            next.set(inputKey(ticketId, id), { ...entry, taken: true });
    }

    return next;
};

export const inputKey = (ticketId: string, inputId: string): string =>
    `${ticketId}\u0000${inputId}`;

export const empty: MemoryState = {
    transcripts: new Map(),
    intents: new Map(),
    outcomes: new Map(),
    inputs: new Map(),
};

/** The state without everything of a Ticket, and whether anything of it was there. */
export const cleared = (
    s: MemoryState,
    ticketId: string
): readonly [boolean, MemoryState] => {
    const calls = Array.from(s.intents.values()).flatMap((intent) =>
        intent.ticketId === ticketId ? [intent.id] : []
    );

    const inputs = Array.from(s.inputs).filter(
        ([, entry]) => entry.ticketId !== ticketId
    );

    const transcripts = new Map(s.transcripts);
    const intents = new Map(s.intents);
    const outcomes = new Map(s.outcomes);

    const found =
        transcripts.delete(ticketId) ||
        calls.length > 0 ||
        inputs.length < s.inputs.size;

    for (const id of calls) {
        intents.delete(id);
        outcomes.delete(id);
    }

    return [
        found,
        {
            transcripts,
            intents,
            outcomes,
            inputs: new Map(inputs),
        },
    ];
};
