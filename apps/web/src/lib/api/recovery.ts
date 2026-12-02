// Owns the contract of Recovery: each piece of queued work and each message that did not go out, with the work
// it is for and when haumea tries it next.
import { type StuckMessage } from "@/lib/api/overview";

/** One piece of queued work as a person reads it. */
export interface QueuedWork {
    kind: string;
    key: string;
    /** It waits for its first try, it tries again after a failure, or it is paused. */
    state: "waiting" | "pending" | "parked";
    attempts: number;
    /** When haumea tries it next, in epoch milliseconds. Absent for paused work. */
    due?: number | undefined;
    error: string;
    ticketId?: string;
    /** The title of that Ticket. */
    title?: string;
    /** What the try does: the message to send, the Report to tell. */
    text?: string;
    /** For a message: the Source it goes to. */
    to?: string;
    /** haumea would run it again now if a person asked. */
    canRetry: boolean;
}

/** A message that did not go out, with its Ticket's title and the next try of its sending. */
export interface StuckMessageView extends StuckMessage {
    title?: string;
    due?: number;
    canRetry: boolean;
}

/** One thing to recover, one time: queued work, or a message with the queued work that sends it. */
export interface RecoveryItem {
    id: string;
    /** `message` for a message; else the kind of the queued work. */
    kind: string;
    state: "waiting" | "pending" | "parked" | "abandoned";
    attempts: number;
    due?: number;
    /** The cause in a person's words, and the raw error behind it. */
    cause: string;
    error: string;
    ticketId?: string;
    title?: string;
    text?: string;
    /** For a message: where it goes. */
    to?: { source: string; address: string };
    /** What a retry names. Absent: nothing sends it again. */
    retry?: { kind: string; key: string };
}

/** What Recovery reads. `items` is each thing one time; an older haumea answers only the two lists. */
export interface RecoveryState {
    now: number;
    items?: RecoveryItem[];
    queued: QueuedWork[];
    messages: StuckMessageView[];
}

/** What came of a retry: the item ran, it failed one more time, or it still runs. */
export interface RetryResult {
    result?: "ran" | "failed" | "running";
    cause?: string;
    attempts?: number;
    due?: number;
}
