// The unsaved Policy draft, kept in the browser's session so a reload does not lose a person's edits. A draft
// belongs to the revision it was made from: one of another revision is not brought back.
import type { PolicyConfig } from "@/lib/api";

const KEY = "haumea.policy.draft";

/** A draft as it is stored: the revision it was made from, and the Policy as the person left it. */
export interface StoredDraft {
    readonly base: number;
    readonly policy: PolicyConfig;
}

const MODES: ReadonlyArray<string> = ["off", "observe", "auto"];

/**
 * The stored draft of a text, when it is one of `revision`. A text that is not JSON, has another shape (an older
 * haumea's), or is of another revision gives nothing.
 */
export const draftOf = (
    text: string | null,
    revision: number
): PolicyConfig | undefined => {
    if (text === null) return undefined;

    try {
        // SAFETY: the session's text is this file's own, but may be an older haumea's: every part that is read
        // is checked below, and a text of any other shape throws there or fails a check. The host checks every
        // field of the Policy again at a save.
        const stored = JSON.parse(text) as Partial<StoredDraft> | null;

        if (stored?.base !== revision || stored.policy === undefined)
            return undefined;

        const { policy } = stored;

        return MODES.includes(policy.mode) &&
            Array.isArray(policy.rules) &&
            Array.isArray(policy.tools) &&
            Object.keys(policy.sources).length >= 0
            ? policy
            : undefined;
    } catch {
        return undefined;
    }
};

/** The draft that the session keeps for this revision, if any. */
export const loadDraft = (revision: number): PolicyConfig | undefined =>
    draftOf(sessionStorage.getItem(KEY), revision);

/** Keep the draft, or forget it when there is none (saved, or discarded). */
export const keepDraft = (draft: StoredDraft | undefined): void => {
    if (draft === undefined) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, JSON.stringify(draft));
};
