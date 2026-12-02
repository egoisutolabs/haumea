// Owns the saved views of a list: a name for the filters a person uses again, kept in this browser. A view is
// only the filters of an address, so opening one is following a link.
import { useSyncExternalStore } from "react";

/** One saved view: its name, and the filters of the address it leads to. */
export interface SavedView {
    name: string;
    query: Record<string, string>;
}

const PREFIX = "haumea.views.";

const listeners = new Set<() => void>();

// The value as it was read last, by list: `useSyncExternalStore` needs the same array while nothing changed.
const cache = new Map<string, { text: string; views: SavedView[] }>();

const isView = (value: unknown): value is SavedView => {
    if (typeof value !== "object" || value === null) return false;

    return (
        "name" in value &&
        typeof value.name === "string" &&
        "query" in value &&
        typeof value.query === "object" &&
        value.query !== null &&
        Object.values(value.query).every((entry) => typeof entry === "string")
    );
};

const read = (list: string): SavedView[] => {
    let text = "";

    try {
        text = localStorage.getItem(PREFIX + list) ?? "";
    } catch {
        // A browser that keeps nothing has no saved views.
    }

    const known = cache.get(list);

    if (known?.text === text) return known.views;

    let views: SavedView[] = [];

    try {
        const parsed: unknown = text === "" ? [] : JSON.parse(text);

        views = Array.isArray(parsed) ? parsed.filter(isView) : [];
    } catch {
        // What is stored is not a list of views: the person starts with none.
    }

    cache.set(list, { text, views });

    return views;
};

const write = (list: string, views: SavedView[]): void => {
    try {
        localStorage.setItem(PREFIX + list, JSON.stringify(views));
    } catch {
        // The storage is full or off: the view is not kept.
    }

    for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
    listeners.add(listener);

    return () => {
        listeners.delete(listener);
    };
};

/**
 * The saved views of the list `list`, with the functions that keep one and remove one. A view kept under a name
 * that exists replaces it.
 */
export const useSavedViews = (list: string) => ({
    views: useSyncExternalStore(subscribe, () => read(list)),
    save: (view: SavedView) =>
        write(list, [
            ...read(list).filter((each) => each.name !== view.name),
            view,
        ]),
    remove: (name: string) =>
        write(
            list,
            read(list).filter((each) => each.name !== name)
        ),
});
