// Owns the texts a person is typing and has not sent: the message of each conversation of Ask, and the answer to
// each question. A draft is kept in the browser's session under its own key, so a reload, or a visit to another
// page, does not lose it; sending it clears it.
import { useSyncExternalStore } from "react";

const PREFIX = "haumea.draft.";

const listeners = new Set<() => void>();

const read = (key: string): string => {
    try {
        return sessionStorage.getItem(PREFIX + key) ?? "";
    } catch {
        // A browser that keeps no session has no drafts: the field starts empty.
        return "";
    }
};

/** Keeps `text` as the draft of `key`. An empty text removes the draft. */
export const writeDraft = (key: string, text: string): void => {
    try {
        if (text === "") sessionStorage.removeItem(PREFIX + key);
        else sessionStorage.setItem(PREFIX + key, text);
    } catch {
        // The session is full or off: the field still holds the text until the page goes.
    }

    for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

/** The draft of `key` and the function that changes it: `const [draft, setDraft] = useDraft("ask:c1")`. */
export const useDraft = (key: string): [string, (text: string) => void] => [
    useSyncExternalStore(subscribe, () => read(key)),
    (text) => writeDraft(key, text),
];
