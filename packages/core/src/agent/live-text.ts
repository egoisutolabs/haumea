// Owns live text: what a model wrote so far in the turn that runs now, for a person who watches.
// It is a preview in memory only. It is never journaled, it is never evidence, a restart loses it, and nothing
// reads it to make a decision. The record of a turn is its final response, as before.
import { Context, Layer } from "effect";

/** The most characters kept for one key. Older text is dropped first. */
export const LIVE_TEXT_CHARS = 8000;

/**
 * The live texts by key. The key of a Ticket's agent is the Ticket id. The functions are plain: the texts live in
 * memory, and a plugin's model calls them from outside Effect.
 */
export interface LiveTexts {
    /** Whether anyone can read the texts. When this is `false`, no model call streams. */
    readonly on: boolean;
    /** Start a turn of `key` with an empty text. */
    readonly begin: (key: string) => void;
    /** Add text to the turn of `key`. Without a turn it does nothing. */
    readonly append: (key: string, delta: string) => void;
    /** End the turn of `key` and drop its text. */
    readonly end: (key: string) => void;
    /** The text of the turn of `key` so far, or nothing when no turn runs. */
    readonly read: (key: string) => string | undefined;
}

const NOBODY: LiveTexts = {
    on: false,
    begin: () => undefined,
    append: () => undefined,
    end: () => undefined,
    read: () => undefined,
};

/** The live texts of this process. The default keeps nothing, so a host without a dashboard pays nothing. */
export const LiveText = Context.Reference<LiveTexts>("haumea/LiveText", {
    defaultValue: () => NOBODY,
});

/** Live texts that are kept in memory, each cut to its newest `LIVE_TEXT_CHARS` characters. */
export const liveTexts = (): LiveTexts => {
    const texts = new Map<string, string>();

    return {
        on: true,
        begin: (key) => {
            texts.set(key, "");
        },
        append: (key, delta) => {
            const text = texts.get(key);

            if (text !== undefined)
                texts.set(key, (text + delta).slice(-LIVE_TEXT_CHARS));
        },
        end: (key) => {
            texts.delete(key);
        },
        read: (key) => texts.get(key),
    };
};

/** The layer of a host with a dashboard: the model turns write the texts, the dashboard reads them. */
export const LiveTextMemory = Layer.sync(LiveText, liveTexts);

/** Where the model turn that runs now shows its text: the texts and the key. */
export interface LiveTarget {
    readonly texts: LiveTexts;
    readonly key: string;
}

/** The most characters of one progress line of a tool. */
export const PROGRESS_CHARS = 500;

/** The progress of one tool call: `show` replaces the line a person sees, `close` drops it. */
export interface ToolProgress {
    readonly show: (text: string) => void;
    readonly close: () => void;
}

/**
 * The progress line of a tool call that runs now, in the live text of its Ticket. Only the newest line is kept,
 * under the tool's name. Like all live text it is a preview: it is never journaled and no rule reads it. A tool
 * call runs between two model turns, so the line never mixes with a model's text.
 */
export const toolProgress = (
    target: LiveTarget,
    tool: string
): ToolProgress => {
    let wrote = false;

    return {
        show: (text) => {
            // A plugin is plain JavaScript: it may pass something that is not text.
            if (typeof text !== "string") return;

            wrote = true;
            target.texts.begin(target.key);
            target.texts.append(
                target.key,
                `${tool}: ${text.slice(0, PROGRESS_CHARS)}`
            );
        },
        close: () => {
            if (wrote) target.texts.end(target.key);
        },
    };
};

/**
 * The target of the model request that runs now, or nothing. Only the model turn of a Ticket's agent sets it.
 * The assessor, the helper agents and compaction do not: nobody watches them live.
 */
export const LiveTurn = Context.Reference<LiveTarget | undefined>(
    "haumea/LiveTurn",
    { defaultValue: () => undefined }
);
