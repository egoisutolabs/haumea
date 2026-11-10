// The page's address is its hash: `#ask`, `#ask/<conversation>`, `#tickets`, `#tickets/<ticket id>`, `#queues`.
import { useSyncExternalStore } from "react";

export type View = "ask" | "overview" | "tickets" | "queues" | "settings";

const VIEWS: readonly View[] = [
    "ask",
    "overview",
    "tickets",
    "queues",
    "settings",
];

const subscribe = (notify: () => void) => {
    addEventListener("hashchange", notify);

    return () => removeEventListener("hashchange", notify);
};

/** The view the hash names, and the id after it (a conversation, or a Ticket). */
/** Where the page is. */
export interface Route {
    view: View;
    id: string | undefined;
}

export const useRoute = (): Route => {
    const hash = useSyncExternalStore(subscribe, () => location.hash);
    const [name = "", ...rest] = hash.slice(1).split("/");
    const view = VIEWS.find((candidate) => candidate === name) ?? "ask";

    const id =
        rest.length === 0 ? undefined : decodeURIComponent(rest.join("/"));

    return { view, id: id === "" ? undefined : id };
};

export const go = (view: View, id?: string): void => {
    location.hash =
        id === undefined ? view : `${view}/${encodeURIComponent(id)}`;
};

export const href = (view: View, id?: string): string =>
    id === undefined ? `#${view}` : `#${view}/${encodeURIComponent(id)}`;
