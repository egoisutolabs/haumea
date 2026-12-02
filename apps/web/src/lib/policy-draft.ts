// The Policy draft that is not applied yet, kept in the browser's session so a reload or a visit to another page
// does not lose a person's edits. A draft keeps the revision it was made from: when another save came since, the
// page says so and does not write over it. The navigation reads here whether a draft waits.
import { useSyncExternalStore } from "react";
import type { PolicyConfig } from "@/lib/api";

const KEY = "haumea.policy.draft";

/** What tells the page that the stored draft changed. */
const CHANGED = "haumea:policy-draft";

/** A draft as it is stored: the revision it was made from, and the Policy as the person left it. */
export interface StoredDraft {
    readonly base: number;
    readonly policy: PolicyConfig;
}

const MODES: ReadonlyArray<string> = ["off", "observe", "auto"];

/**
 * The stored draft of a text. A text that is not JSON or has another shape (an older haumea's) gives nothing.
 * A draft of an older revision comes back too, with its `base`: the page offers to move it onto the newer one.
 */
export const draftOf = (text: string | null): StoredDraft | undefined => {
    if (text === null) return undefined;

    try {
        // SAFETY: the session's text is this file's own, but may be an older haumea's: every part that is read
        // is checked below, and a text of any other shape throws there or fails a check. The host checks every
        // field of the Policy again at a save.
        const stored = JSON.parse(text) as Partial<StoredDraft> | null;

        if (
            stored === null ||
            typeof stored.base !== "number" ||
            stored.policy === undefined
        )
            return undefined;

        const { base, policy } = stored;

        return MODES.includes(policy.mode) &&
            Array.isArray(policy.rules) &&
            Array.isArray(policy.tools) &&
            Object.keys(policy.sources).length >= 0
            ? { base, policy }
            : undefined;
    } catch {
        return undefined;
    }
};

/** The draft that the session keeps, if any. */
export const loadDraft = (): StoredDraft | undefined =>
    draftOf(sessionStorage.getItem(KEY));

/** Keep the draft, or forget it when there is none (applied, or discarded). */
export const keepDraft = (draft: StoredDraft | undefined): void => {
    const text = draft === undefined ? null : JSON.stringify(draft);

    if (text === sessionStorage.getItem(KEY)) return;

    if (text === null) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, text);

    window.dispatchEvent(new Event(CHANGED));
};

const subscribe = (onChange: () => void): (() => void) => {
    window.addEventListener(CHANGED, onChange);

    return () => window.removeEventListener(CHANGED, onChange);
};

/** Whether a draft of the Policy waits, on any page of the dashboard. */
export const useDraftWaits = (): boolean =>
    useSyncExternalStore(subscribe, () => sessionStorage.getItem(KEY) !== null);
