// Owns the name a person gives themselves in this browser. The dashboard has no sign-in: the name is kept here,
// sent with an answer as a claim, and recorded by haumea as a claim. It proves nothing about who answered.
import { useSyncExternalStore } from "react";

const KEY = "haumea.name";

const listeners = new Set<() => void>();

/** The name of this browser, or nothing when the person gave none. */
export const claimedName = (): string => {
    try {
        return localStorage.getItem(KEY) ?? "";
    } catch {
        return "";
    }
};

/** Keeps the name for this browser. An empty name removes it. */
export const setClaimedName = (name: string) => {
    try {
        const trimmed = name.trim().slice(0, 80);

        if (trimmed === "") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, trimmed);
    } catch {
        // A browser that keeps nothing answers without a name.
    }

    for (const listener of listeners) listener();
};

/** The name of this browser, read again when it changes. */
export const useClaimedName = (): string =>
    useSyncExternalStore(
        (listener) => {
            listeners.add(listener);

            return () => listeners.delete(listener);
        },
        claimedName,
        () => ""
    );
