// The Journal in memory: the operations of the port on one Ref. The layer of it is `MemoryJournal` in `journal.ts`.
import { Effect, Ref } from "effect";
import type { Journal } from "./journal.ts";
import { cleared, empty, inputKey, taking } from "./journal-memory-state.ts";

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
            Ref.update(state, (s) => ({
                ...s,
                intents: new Map(s.intents).set(intent.id, intent),
            })),
        finish: (callId, output) =>
            Ref.update(state, (s) => ({
                ...s,
                outcomes: new Map(s.outcomes).set(callId, output),
            })),
        outcome: (callId) => Effect.map(read, (s) => s.outcomes.get(callId)),
        intent: (callId) => Effect.map(read, (s) => s.intents.get(callId)),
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
                        !s.outcomes.has(intent.id)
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
