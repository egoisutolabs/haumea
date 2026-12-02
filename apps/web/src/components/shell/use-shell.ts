// Owns what the shell knows of haumea on every page: whether anything needs a person, whether it works, and the
// counts beside the navigation.
import { useQuery } from "@tanstack/react-query";
import { api, type Health } from "@/lib/api";
import { type InboxCounts, type Judging } from "@/lib/api/inbox";
import { inboxOf } from "@/lib/api/overview";
import { toRecover } from "@/views/overview/trouble";
import { type ShellStatus, shellStatus } from "@/lib/words/health";

/** The state of the whole for the status line and the navigation. */
export interface Shell {
    /** How many things need a person, each one counted once. Absent before the first answer. */
    needs: number | undefined;
    /** The same by what they are: what failed, what waits for a decision, what waits too long. */
    counts: InboxCounts | undefined;
    /** How the judging of new messages is. Absent before the first answer, and with an older haumea. */
    judging: Judging | undefined;
    /** The health board, for a page that must say the same as the Overview. */
    board: Readonly<Record<string, Health>> | undefined;
    /** How many pieces of queued work and messages are paused or keep failing. */
    recover: number;
    /** How many Tickets are open. */
    open: number;
    health: ShellStatus;
}

/** Reads the Overview every three seconds: the same read the Overview page shows. */
export const useShell = (): Shell => {
    const overview = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: 3000,
    });

    const data = overview.data;
    const unread = shellStatus(undefined, 0, true);

    // The shell stands around every page: an answer that is not the Overview's shape (another haumea behind the
    // same address, a proxy's page) must not take the navigation down with it. It reads as "no answer".
    try {
        const counts = data === undefined ? undefined : inboxOf(data).counts;

        return {
            needs: counts?.total,
            counts,
            judging: data?.judging,
            board: data?.health,
            recover: data === undefined ? 0 : toRecover(data),
            open: data?.counts.open ?? 0,
            health: shellStatus(
                data?.health,
                data?.counts.worker ?? 0,
                overview.isError,
                counts?.total ?? 0
            ),
        };
    } catch {
        return {
            needs: undefined,
            counts: undefined,
            judging: undefined,
            board: undefined,
            recover: 0,
            open: 0,
            health: unread,
        };
    }
};
