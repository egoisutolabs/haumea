// Recovery in the operator's dashboard: each piece of queued work that waits, fails or is paused, with the work it
// is for, what it tries and when it tries next, the messages that did not go out the same way, and a person's
// retry of one item. The queue itself is `core/effects.ts`; nothing here decides whether an effect may run.
import { Clock, Effect, Layer, Schema } from "effect";
import type { ListedEffect } from "../core/effects.ts";
import { EffectQueue, PARKED } from "../core/effects.ts";
import { NOTICE } from "../core/engine/reports.ts";
import { REPLY } from "../core/outbox.ts";
import { Store } from "../core/ports.ts";
import { Receipts, type StuckReceipt } from "../core/receipts.ts";
import { DELIVERY, HALT, LAUNCH } from "../executor/queued.ts";
import { outcome, routesOn } from "./route.ts";

/** The most characters of one text of a row. */
const LINE_CHARS = 300;

const cut = (text: string): string =>
    text.length <= LINE_CHARS ? text : `${text.slice(0, LINE_CHARS)}…`;

/** Whether haumea still tries a piece of queued work: it waits for its first try, it tries again, or it is paused. */
export type QueuedState = "waiting" | "pending" | "parked";

/** One piece of queued work as a person reads it. */
export interface QueuedView {
    readonly kind: string;
    readonly key: string;
    readonly state: QueuedState;
    /** Failed tries so far. */
    readonly attempts: number;
    /** When haumea tries it next, in epoch milliseconds. Absent for paused work: no time brings it back. */
    readonly due?: number;
    /** The last error, whole up to the queue's own limit. Empty while no try failed. */
    readonly error: string;
    /** The Ticket the work is for, when the record names one. */
    readonly ticketId?: string;
    /** That Ticket's title. */
    readonly title?: string;
    /** What the try does, when the record says more than the kind: the message to send, the Report to tell. */
    readonly text?: string;
    /** For a message: the Source it goes to. */
    readonly to?: string;
    /** A person can run it again now: a try failed, or it is paused. Work that waits for its first try runs alone. */
    readonly canRetry: boolean;
}

/**
 * Why a try failed, in the words of a person. The raw error of a Source or of a queue is a class name and a
 * short text (`TypeError: fetch failed`): it stays beside this sentence, one level below.
 */
export const plainCause = (error: string): string => {
    if (error.trim() === "") return "";

    const status = /\b(?:HTTP|status|replied|answered)\D{0,12}(\d{3})\b/i.exec(
        error
    )?.[1];

    if (status !== undefined)
        return `The destination answered with an error (status ${status}).`;

    if (
        /fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket|network/i.test(
            error
        )
    )
        return "The destination did not answer: the connection failed. Check that it runs and that its address is right.";

    if (/timed? ?out|ETIMEDOUT|in time/i.test(error))
        return "The destination did not answer in time.";

    return "The try failed.";
};

/**
 * One thing to recover, one time: a piece of queued work, or a message that did not go out together with the
 * queued work that sends it. The page lists these, and counts them.
 */
export interface RecoveryItem {
    readonly id: string;
    /** `message` for a message to a person or a system; else the kind of the queued work. */
    readonly kind: string;
    readonly state: QueuedState | "abandoned";
    readonly attempts: number;
    readonly due?: number | undefined;
    /** The cause in a person's words, and the raw error behind it. */
    readonly cause: string;
    readonly error: string;
    readonly ticketId?: string | undefined;
    readonly title?: string | undefined;
    readonly text?: string | undefined;
    /** For a message: the Source it goes to, and the address in it. */
    readonly to?:
        | { readonly source: string; readonly address: string }
        | undefined;
    /** What a retry names: the queued work. Absent when haumea gave the message up: nothing sends it again. */
    readonly retry?:
        | { readonly kind: string; readonly key: string }
        | undefined;
}

/** How long a retry waits to see what came of it, and how often it looks. */
const RETRY_WATCH = 5000;

const RETRY_LOOK = 150;

/** A view while it is built: its optional parts are added one by one. */
type Writable<Record> = { -readonly [Key in keyof Record]: Record[Key] };

const stateOf = (row: ListedEffect): QueuedState =>
    row.due === PARKED ? "parked" : row.attempts > 0 ? "pending" : "waiting";

const Target = Schema.fromJsonString(
    Schema.Struct({ ticketId: Schema.String })
);

const decodeTarget = Schema.decodeUnknownOption(Target);

// The Report an effect tells the orchestrator has the key `<ticket>:report<n>`.
const NOTICE_KEY = /^(.*):report\d+$/;

/**
 * The Ticket a piece of queued work is for, from its own record: the payload of the execution effects, the key of
 * a notice. A message's Ticket is in its receipt (`queuedWork`). A kind this file does not know names none.
 */
export const ticketOfEffect = (row: ListedEffect): string | undefined => {
    if (row.kind === LAUNCH || row.kind === DELIVERY || row.kind === HALT) {
        const target = decodeTarget(row.payload);

        return target._tag === "Some" ? target.value.ticketId : undefined;
    }

    if (row.kind === NOTICE) return NOTICE_KEY.exec(row.key)?.[1];

    return undefined;
};

/** The routes of Recovery, for a dashboard that listens on `port`. */
export const recoveryRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const effects = yield* EffectQueue;
            const receipts = yield* Receipts;
            const store = yield* Store;
            const route = routesOn(port);

            const titleOf = (ticketId: string | undefined) =>
                ticketId === undefined
                    ? Effect.succeed(undefined)
                    : Effect.map(store.ticket(ticketId), (ticket) =>
                          ticket === undefined ? undefined : cut(ticket.title)
                      );

            const queuedView = (row: ListedEffect) =>
                Effect.gen(function* () {
                    const receipt =
                        row.kind === REPLY
                            ? yield* receipts.get(row.key)
                            : undefined;

                    const ticketId =
                        receipt?.message.ticketId ?? ticketOfEffect(row);

                    const title = yield* titleOf(ticketId);
                    const state = stateOf(row);

                    const text =
                        receipt !== undefined
                            ? cut(receipt.message.text)
                            : row.kind === NOTICE
                              ? cut(row.payload)
                              : undefined;

                    const view: Writable<QueuedView> = {
                        kind: row.kind,
                        key: row.key,
                        state,
                        attempts: row.attempts,
                        error: row.error,
                        canRetry: state !== "waiting",
                    };

                    if (row.due !== PARKED) view.due = row.due;

                    if (ticketId !== undefined) view.ticketId = ticketId;

                    if (title !== undefined) view.title = title;

                    if (text !== undefined) view.text = text;

                    if (receipt !== undefined)
                        view.to = receipt.message.channel.source;

                    return view satisfies QueuedView;
                });

            const messageView = (
                entry: StuckReceipt,
                listed: ReadonlyArray<ListedEffect>
            ) =>
                Effect.gen(function* () {
                    // The effect that sends the message, while haumea still holds one for it.
                    const effect = listed.find(
                        (row) =>
                            row.kind === REPLY && row.key === entry.message.id
                    );

                    const title = yield* titleOf(entry.message.ticketId);

                    return {
                        ...entry,
                        title,
                        // When its sending is tried next. A paused or given-up message has no such time.
                        due:
                            effect === undefined || effect.due === PARKED
                                ? undefined
                                : effect.due,
                        // A message haumea gave up has no effect any more: nothing can send it again.
                        canRetry:
                            effect !== undefined &&
                            stateOf(effect) !== "waiting",
                    };
                });

            return Layer.mergeAll(
                route("GET", "/api/recovery", () =>
                    Effect.gen(function* () {
                        const listed = yield* effects.listed;

                        const queued = yield* Effect.forEach(
                            listed,
                            queuedView
                        );

                        const stuck = yield* receipts.stuck;

                        const messages = yield* Effect.forEach(stuck, (entry) =>
                            messageView(entry, listed)
                        );

                        // Each thing one time. A message and the queued work that sends it are one item.
                        const items: RecoveryItem[] = [
                            ...queued.map((row): RecoveryItem => {
                                const receipt =
                                    row.kind === REPLY
                                        ? stuck.find(
                                              (entry) =>
                                                  entry.message.id === row.key
                                          )
                                        : undefined;

                                return {
                                    id: `${row.kind}:${row.key}`,
                                    kind:
                                        row.kind === REPLY
                                            ? "message"
                                            : row.kind,
                                    state: row.state,
                                    attempts: Math.max(
                                        row.attempts,
                                        receipt?.attempts ?? 0
                                    ),
                                    due: row.due,
                                    error: row.error || (receipt?.error ?? ""),
                                    cause: plainCause(
                                        row.error || (receipt?.error ?? "")
                                    ),
                                    ticketId: row.ticketId,
                                    title: row.title,
                                    text: row.text,
                                    to: receipt?.message.channel,
                                    retry: row.canRetry
                                        ? { kind: row.kind, key: row.key }
                                        : undefined,
                                };
                            }),
                            ...messages
                                .filter(
                                    (entry) =>
                                        !listed.some(
                                            (row) =>
                                                row.kind === REPLY &&
                                                row.key === entry.message.id
                                        )
                                )
                                .map((entry): RecoveryItem => ({
                                    id: `message:${entry.message.id}`,
                                    kind: "message",
                                    state:
                                        entry.state === "parked"
                                            ? "parked"
                                            : entry.state === "abandoned"
                                              ? "abandoned"
                                              : "pending",
                                    attempts: entry.attempts,
                                    error: entry.error ?? "",
                                    cause: plainCause(entry.error ?? ""),
                                    ticketId: entry.message.ticketId,
                                    title: entry.title,
                                    text: cut(entry.message.text),
                                    to: entry.message.channel,
                                })),
                        ];

                        return {
                            now: yield* Clock.currentTimeMillis,
                            items,
                            queued,
                            messages,
                        };
                    })
                ),
                // One item again, now. The queue runs it with the tries it normally makes; a paused item comes
                // back as `unpark` brings it back, with its failed tries still counted.
                route("POST", "/api/effect/retry", (query) =>
                    Effect.gen(function* () {
                        const kind = query.get("kind") ?? "";
                        const key = query.get("key") ?? "";

                        const row = (yield* effects.listed).find(
                            (each) => each.kind === kind && each.key === key
                        );

                        if (row === undefined)
                            return outcome(
                                false,
                                "This item is no longer queued: it ran, or it was given up."
                            );

                        if (stateOf(row) === "waiting")
                            return outcome(
                                false,
                                "This item did not fail: it runs by itself."
                            );

                        // The queue's own rule: due now, its failed tries kept, the runner woken.
                        if (!(yield* effects.retryNow(kind, key)))
                            return outcome(
                                false,
                                "This item is no longer queued: it ran, or it was given up."
                            );

                        yield* Effect.logInfo("effect retried", {
                            kind,
                            key,
                            by: "operator",
                        });

                        // What came of it, so the page can say it: the item left the queue (it ran), or it
                        // failed one more time. A try that takes longer answers that it still runs.
                        const started = yield* Clock.currentTimeMillis;
                        // How long the page waits for the result: a caller that does not wait says 0.
                        const asked = Number(query.get("wait") ?? RETRY_WATCH);

                        const watch = Number.isFinite(asked)
                            ? Math.min(Math.max(asked, 0), RETRY_WATCH)
                            : RETRY_WATCH;

                        if (watch === 0)
                            return { done: true, result: "running" as const };

                        for (;;) {
                            yield* Effect.sleep(RETRY_LOOK);

                            const now = (yield* effects.listed).find(
                                (each) => each.kind === kind && each.key === key
                            );

                            if (now === undefined)
                                return { done: true, result: "ran" as const };

                            if (
                                now.attempts > row.attempts ||
                                (row.due !== PARKED && now.due === PARKED)
                            )
                                return {
                                    done: true,
                                    result: "failed" as const,
                                    cause: plainCause(now.error),
                                    error: now.error,
                                    attempts: now.attempts,
                                    due:
                                        now.due === PARKED
                                            ? undefined
                                            : now.due,
                                };

                            if (
                                (yield* Clock.currentTimeMillis) - started >
                                watch
                            )
                                return {
                                    done: true,
                                    result: "running" as const,
                                };
                        }
                    })
                )
            );
        })
    );
