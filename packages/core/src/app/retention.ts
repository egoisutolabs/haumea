// Retention: the Journal of a Ticket that ended long ago is removed, so the state file stops growing with every
// Ticket haumea ever had. The Journal (transcripts and tool results) is nearly all of the state's size.
import { Clock, Context, Duration, Effect } from "effect";
import { Journal } from "../agent/journal.ts";
import { isOpen } from "../core/models/ticket.ts";
import { Store } from "../core/ports.ts";

/**
 * How many days the Journal of an ended Ticket is kept (`state.keepDays`). Not set: for ever, which is the default,
 * because what is removed cannot be read again.
 */
export const KeepDays = Context.Reference<number | undefined>(
    "haumea/KeepDays",
    { defaultValue: () => undefined }
);

/** How often the retention pass runs. */
export const RETENTION_INTERVAL = Duration.days(1);

/**
 * One pass: clear the Journal of each Ticket that ended more than `KeepDays` ago. The Ticket itself stays, with its
 * Reports, their evidence quotes and its unknown outcomes, and so do its messages and Decisions: a person can still
 * read what was asked and what was answered, but not the agent's steps or a tool's full result. The Ticket is
 * marked (`journalClearedAt`): the dashboard says why a result has no raw data, and an agent that resumes the
 * Ticket is told that its earlier steps are gone. Answers how many Journals it cleared.
 */
export const retentionPass = Effect.gen(function* () {
    const days = yield* KeepDays;

    if (days === undefined) return 0;

    const store = yield* Store;
    const journal = yield* Journal;
    const now = yield* Clock.currentTimeMillis;

    const before = new Date(
        now - Duration.toMillis(Duration.days(days))
    ).toISOString();

    let cleared = 0;

    const at = new Date(now).toISOString();

    // The Journal and the mark on the Ticket change together, so a cleared Ticket always says that it is.
    const clear = (id: string) =>
        store.transact(
            Effect.gen(function* () {
                // The list was read before this transaction: an attach may have opened the Ticket again since.
                // Only a Ticket that is still ended, and still that old, loses its Journal.
                const ticket = yield* store.ticket(id);

                if (
                    ticket === undefined ||
                    isOpen(ticket) ||
                    (ticket.ended?.at ?? at) >= before
                )
                    return false;

                if (!(yield* journal.clear(id))) return false;

                yield* store.saveTicket({ ...ticket, journalClearedAt: at });

                return true;
            })
        );

    for (const id of yield* store.endedBefore(before))
        if (yield* clear(id)) cleared += 1;

    if (cleared > 0)
        yield* Effect.logInfo("retention cleared Journals", {
            tickets: cleared,
            endedBefore: before,
        });

    return cleared;
});
