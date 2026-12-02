// Owns the activity feed for plugins: the poll that reads stored Decisions, Tickets and Approvals and gives each
// new entry to the plugins' `activity` hooks. The feed is best effort: its cursor lives only in this serving scope.
// `activity/entries.ts` builds the entries, `activity/pages.ts` reads the records, `activity/notify.ts` delivers.
import { Effect, Layer } from "effect";
import { performance } from "node:perf_hooks";
import {
    type ActivityEntry,
    decisionEntry,
    ticketEntries,
} from "../admin/activity.ts";
import { approvalActivityAt, ApprovalLog } from "../core/approval-log.ts";
import { Store } from "../core/ports.ts";
import { compareActivity, ticketActivityAt } from "../store/activity.ts";
import { approvalEntries, ticketEvents } from "./activity/entries.ts";
import { activityQueues } from "./activity/notify.ts";
import { visitPages } from "./activity/pages.ts";
import type { LoadedPlugin } from "./loaded.ts";
import { Plugins } from "./load.ts";

/** How far back each pass reads again, in milliseconds: a record can be stored a little after its own time. */
const OVERLAP = 10_000;

/** Poll every three seconds, starting at this process's birth. The fiber stops when the serving scope closes. */
export const PluginActivity = Layer.effectDiscard(
    Effect.gen(function* () {
        if (wantActivity(yield* Plugins).length === 0) return;

        const pollOnce = yield* newActivityPoll(performance.timeOrigin);

        const pollOrLog = Effect.catchCause(pollOnce, (cause) =>
            Effect.logWarning(
                "the plugin activity feed could not read the Store",
                cause
            )
        );

        yield* Effect.forkScoped(
            Effect.forever(Effect.andThen(pollOrLog, Effect.sleep("3 seconds")))
        );
    })
);

/** The plugins that have an `activity` hook. */
const wantActivity = (plugins: ReadonlyArray<LoadedPlugin>) =>
    plugins.filter((plugin) =>
        plugin.hooks.some((hook) => hook.activity !== undefined)
    );

/** What one feed keeps between its passes. */
interface Feed {
    readonly store: Store["Service"];
    readonly approvals: ApprovalLog["Service"];
    /** Give an entry to one plugin's queue. `waiting` is how many entries wait in it. */
    readonly queues: ReadonlyArray<
        ((entry: ActivityEntry) => Effect.Effect<void>) & {
            readonly waiting: Effect.Effect<number>;
        }
    >;
    /** The feed gives nothing older than this. */
    readonly since: number;
    /** The time the last pass read up to. */
    cursor: number;
    /** The entries given inside the overlap, by id with their time, so the next pass does not give them again. */
    readonly given: Map<string, number>;
}

/** How many notices may wait in a queue before a pass gives its hook more turns, and how many turns at most. */
const CROWDED = 100;
const DRAIN_TURNS = 16;

/** The time window of one pass. It is fixed for the whole pass, through every page and write during it. */
interface Window {
    readonly from: number;
    readonly through: number;
}

/**
 * Make one feed and its delivery fibers, and answer the Effect of one pass. Run the pass again to poll again: it
 * gives each entry one time.
 */
export const newActivityPoll = (since: number) =>
    Effect.gen(function* () {
        const plugins = wantActivity(yield* Plugins);

        if (plugins.length === 0) return Effect.void;

        const feed: Feed = {
            store: yield* Store,
            approvals: yield* ApprovalLog,
            queues: yield* activityQueues(plugins),
            since,
            cursor: since,
            given: new Map(),
        };

        return pollOnce(feed);
    });

/** One pass: give every entry of the window that was not given yet, then move the cursor. */
const pollOnce = (feed: Feed) =>
    Effect.gen(function* () {
        const window: Window = {
            from: Math.max(feed.since, feed.cursor - OVERLAP),
            through: Date.now(),
        };

        yield* giveDecisions(feed, window);
        yield* giveTicketEntries(feed, window);
        yield* giveApprovalEntries(feed, window);

        feed.cursor = Math.max(feed.cursor, window.through);

        for (const [id, at] of feed.given)
            if (at < feed.cursor - OVERLAP) feed.given.delete(id);
    });

/** Give one entry to every plugin's queue, unless it is outside the window or was given before. */
const give = (feed: Feed, window: Window, entry: ActivityEntry) =>
    Effect.gen(function* () {
        if (
            entry.at < window.from ||
            entry.at > window.through ||
            feed.given.has(entry.id)
        )
            return;

        feed.given.set(entry.id, entry.at);

        for (const enqueue of feed.queues) yield* enqueue(entry);

        // Let the delivery fibers run between the entries of a long pass. A hook's Effect takes more than one
        // turn of the scheduler, so a queue that fills gets some more: a hook that keeps up loses no notice of a
        // burst. A hook that does not keep up is not waited for: its queue drops its oldest notice.
        yield* Effect.yieldNow;

        for (let turn = 0; turn < DRAIN_TURNS; turn++) {
            const waiting = yield* Effect.forEach(
                feed.queues,
                (queue) => queue.waiting
            );

            if (waiting.every((count) => count < CROWDED)) break;

            yield* Effect.yieldNow;
        }
    });

const giveDecisions = (feed: Feed, window: Window) =>
    visitPages({
        read: feed.store.decisionsSince,
        key: (row) => ({ at: Date.parse(row.at) || 0, id: row.id }),
        since: window.from,
        through: window.through,
        visit: (decision) =>
            Effect.gen(function* () {
                // The entry's id needs no Trigger: a Decision given before costs no read of its Trigger.
                if (feed.given.has(decisionEntry(decision, undefined).id))
                    return;

                const trigger = yield* feed.store.trigger(decision.triggerId);

                yield* give(feed, window, decisionEntry(decision, trigger));
            }),
    });

const giveTicketEntries = (feed: Feed, window: Window) =>
    visitPages({
        read: feed.store.ticketsSince,
        key: (ticket) => ({ at: ticketActivityAt(ticket), id: ticket.id }),
        since: window.from,
        through: window.through,
        visit: (ticket) =>
            Effect.gen(function* () {
                const entries = [
                    ...ticketEntries([ticket], window.from),
                    ...ticketEvents(ticket, window.from),
                ].sort(compareActivity);

                for (const entry of entries) yield* give(feed, window, entry);
            }),
    });

const giveApprovalEntries = (feed: Feed, window: Window) =>
    visitPages({
        read: feed.approvals.since,
        key: (record) => ({
            at: approvalActivityAt(record),
            id: record.request.id,
        }),
        since: window.from,
        through: window.through,
        visit: (record) =>
            Effect.gen(function* () {
                const ticket = yield* feed.store.ticket(
                    record.request.ticketId
                );

                const entries = approvalEntries(
                    record,
                    ticket?.title,
                    window.from
                );

                for (const entry of entries) yield* give(feed, window, entry);
            }),
    });
