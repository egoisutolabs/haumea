// The watches of a Ticket: its agent sets or cancels one, and each poll's answer is recorded with the next timer, or
// with the watch's end and its Input. Each is one transaction.
import { Clock, Effect } from "effect";
import {
    arm,
    cancel as cancelOne,
    polled,
    watchProblem,
    type Polled,
} from "../../lifecycle/watches.ts";
import type { WatchSpec } from "../../models/watch.ts";
import type { EnginePart } from "../part.ts";

export const ticketWatchesPart = (part: EnginePart) => {
    const { store, command, apply } = part;

    const watch = (ticketId: string, spec: WatchSpec) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                if (ticket === undefined) return { refused: "no such Ticket" };

                const problem = watchProblem(ticket, spec);

                if (problem !== undefined) return { refused: problem };

                const armed = yield* apply(
                    arm(ticket, spec, yield* Clock.currentTimeMillis)
                );

                return armed === undefined
                    ? { refused: "the Ticket changed" }
                    : { id: `w${armed.watchCount ?? 0}` };
            })
        );

    const cancelWatch = (ticketId: string, watchId: string) =>
        command(() =>
            Effect.gen(function* () {
                const ticket = yield* store.ticket(ticketId);

                return (yield* apply(cancelOne(ticket, watchId))) !== undefined;
            })
        );

    /** Each poll's record and the next timer, or the watch's end and its Input, commit together. */
    const watchPolled = (ticketId: string, watchId: string, result: Polled) =>
        command(() =>
            Effect.gen(function* () {
                yield* apply(
                    polled(
                        yield* store.ticket(ticketId),
                        watchId,
                        result,
                        yield* Clock.currentTimeMillis
                    )
                );
            })
        );

    return { watch, cancelWatch, watchPolled };
};
