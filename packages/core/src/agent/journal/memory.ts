// The Journal in memory: its state with the changes that are more than one field (taking Inputs, clearing a
// Ticket), and the operations of the port on one Ref. The layer of it is `MemoryJournal` in `journal.ts`.
import { Effect, Ref } from "effect";
import type { Prompt } from "effect/ai";
import {
    CallAmbiguous,
    CallBegunTwice,
    mayBeginAgain,
    type CallIntent,
    type CallOutcome,
    type InboxEntry,
    type Journal,
} from "../journal.ts";

// The state, and its changes that are more than one field.

/** Everything the memory Journal holds, as one value in one Ref. The calls are by `callKey`: Ticket and call id. */
export interface MemoryState {
    readonly transcripts: ReadonlyMap<string, ReadonlyArray<Prompt.Message>>;
    readonly intents: ReadonlyMap<string, CallIntent>;
    readonly outcomes: ReadonlyMap<string, CallOutcome>;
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

/** The key of one Input of one Ticket in the inbox map. */
export const inputKey = (ticketId: string, inputId: string): string =>
    `${ticketId}\u0000${inputId}`;

/** The key of one call of one Ticket: the same call id in another Ticket is another call. */
export const callKey = (ticketId: string, callId: string): string =>
    `${ticketId}\u0000${callId}`;

/** A Journal with nothing in it. */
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
        intent.ticketId === ticketId ? [callKey(ticketId, intent.id)] : []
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

// The operations of the port on one Ref.

/** Make the operations of a Journal that keeps its state in memory. */
export const memoryJournal = Effect.gen(function* () {
    const state = yield* Ref.make(empty);

    const read = Ref.get(state);

    const journal: Journal["Service"] = {
        append: (ticketId, message, takes = []) =>
            Ref.update(state, (s) => ({
                ...s,
                transcripts: new Map(s.transcripts).set(ticketId, [
                    ...(s.transcripts.get(ticketId) ?? []),
                    message,
                ]),
                inputs: taking(s.inputs, ticketId, takes),
            })),
        transcript: (ticketId) =>
            Effect.map(read, (s) => s.transcripts.get(ticketId) ?? []),
        // The memory Journal keeps only the context; it has no raw record to keep.
        checkpoint: (ticketId, messages) =>
            Ref.update(state, (s) => ({
                ...s,
                transcripts: new Map(s.transcripts).set(ticketId, messages),
            })),
        begin: (intent) =>
            Ref.modify(state, (s) => {
                const key = callKey(intent.ticketId, intent.id);
                const before = s.intents.get(key);

                if (
                    before !== undefined &&
                    !mayBeginAgain(before, s.outcomes.has(key), intent)
                )
                    return [false, s];

                return [
                    true,
                    { ...s, intents: new Map(s.intents).set(key, intent) },
                ];
            }).pipe(
                Effect.flatMap((written) =>
                    written
                        ? Effect.void
                        : Effect.die(
                              new CallBegunTwice(
                                  intent.ticketId,
                                  intent.id,
                                  intent.tool
                              )
                          )
                )
            ),
        // An outcome belongs to an intent: one for a call that was never begun is not kept, as in SQLite.
        finish: (callId, output, ticketId) =>
            Ref.modify(state, (s) => {
                const keys =
                    ticketId === undefined
                        ? Array.from(s.intents.values()).flatMap((intent) =>
                              intent.id === callId
                                  ? [callKey(intent.ticketId, callId)]
                                  : []
                          )
                        : [callKey(ticketId, callId)];

                const key = keys[0];

                if (keys.length > 1) return [false, s];

                return [
                    true,
                    key !== undefined && s.intents.has(key)
                        ? {
                              ...s,
                              outcomes: new Map(s.outcomes).set(key, output),
                          }
                        : s,
                ];
            }).pipe(
                Effect.flatMap((one) =>
                    one ? Effect.void : Effect.die(new CallAmbiguous(callId))
                )
            ),
        outcome: (ticketId, callId) =>
            Effect.map(read, (s) => s.outcomes.get(callKey(ticketId, callId))),
        intent: (ticketId, callId) =>
            Effect.map(read, (s) => s.intents.get(callKey(ticketId, callId))),
        used: (ticketId) =>
            Effect.map(read, (s) =>
                Array.from(s.intents.values()).some(
                    (intent) => intent.ticketId === ticketId
                )
            ),
        unfinished: (ticketId) =>
            Effect.map(read, (s) =>
                Array.from(s.intents.values()).filter(
                    (intent) =>
                        intent.ticketId === ticketId &&
                        !s.outcomes.has(callKey(ticketId, intent.id))
                )
            ),
        callsOfTool: (tool, since) =>
            Effect.map(read, (s) =>
                Array.from(s.intents.values()).filter(
                    (intent) =>
                        intent.tool === tool && (intent.at ?? 0) >= since
                )
            ),
        enqueue: (ticketId, input) =>
            Ref.modify(state, (s) => {
                const key = inputKey(ticketId, input.id);

                if (s.inputs.has(key)) return [false, s];

                const inputs = new Map(s.inputs).set(key, {
                    ticketId,
                    input,
                    taken: false,
                });

                return [true, { ...s, inputs }];
            }),
        inbox: (ticketId) =>
            Effect.map(read, (s) =>
                Array.from(s.inputs.values()).flatMap((entry) =>
                    entry.ticketId === ticketId && !entry.taken
                        ? [entry.input]
                        : []
                )
            ),
        waiting: Effect.map(read, (s) => {
            const ids = new Set<string>();

            for (const entry of s.inputs.values())
                if (!entry.taken) ids.add(entry.ticketId);

            return Array.from(ids);
        }),
        take: (ticketId, inputIds) =>
            Ref.update(state, (s) => ({
                ...s,
                inputs: taking(s.inputs, ticketId, inputIds),
            })),
        clear: (ticketId) => Ref.modify(state, (s) => cleared(s, ticketId)),
    };

    return journal;
});
