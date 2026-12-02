// Owns the read of Recovery: the queued work and the messages that did not go out, each with the work it is
// for. A haumea from before that read answers the two plain lists: the page shows those, without the work.
import { useQuery } from "@tanstack/react-query";
import { type Effect, type StuckMessage, api } from "@/lib/api";
import { type RecoveryState } from "@/lib/api/recovery";

/** Marks a piece of queued work whose automatic tries are paused, in the plain list of an older haumea. */
const PAUSED = Number.MAX_SAFE_INTEGER;

/** The plain lists of an older haumea as Recovery reads them: no Ticket, and no retry of one item. */
export const fromLists = (
    effects: Effect[],
    messages: StuckMessage[],
    now: number
): RecoveryState => ({
    now,
    queued: effects.map((row) => ({
        kind: row.kind,
        key: row.key,
        state:
            row.due >= PAUSED
                ? "parked"
                : row.attempts > 0
                  ? "pending"
                  : "waiting",
        attempts: row.attempts,
        error: row.error,
        canRetry: false,
        // A paused item has no time of a next try. JSON drops the absent one, as haumea's own answer does.
        due: row.due >= PAUSED ? undefined : row.due,
    })),
    messages: messages.map((entry) => ({ ...entry, canRetry: false })),
});

/** What Recovery shows, read again every few seconds. `data` is absent until the first answer. */
export const useRecovery = () => {
    const recovery = useQuery({
        queryKey: ["recovery"],
        queryFn: api.recovery,
        refetchInterval: 3000,
        retry: false,
    });

    // Only a haumea that does not have the read is asked for the two lists.
    const older = recovery.isError;

    const effects = useQuery({
        queryKey: ["effects"],
        queryFn: api.effects,
        refetchInterval: 3000,
        enabled: older,
    });

    const messages = useQuery({
        queryKey: ["messages"],
        queryFn: api.messages,
        refetchInterval: 3000,
        enabled: older,
    });

    if (!older) return { data: recovery.data, query: recovery };

    return {
        data:
            effects.data === undefined || messages.data === undefined
                ? undefined
                : fromLists(effects.data, messages.data, Date.now()),
        // The failure a person reads is the one of the list that failed.
        query: effects.isError ? effects : messages,
    };
};
