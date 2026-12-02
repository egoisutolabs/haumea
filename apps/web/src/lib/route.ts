// Owns the page's address. The address is the hash, so the listener serves one page:
// `#<destination>[/<part>…][?<key>=<value>&…]`. The parts name a selection (a Ticket, a conversation, a section, a
// tab) and the query holds the filters and the search of a list, so a reload, Back and a copied link show the same
// page. An address that cannot be read never breaks the page: it is a route of its own that says so.
import { useCallback, useEffect, useSyncExternalStore } from "react";

/** The five destinations, in the order of the navigation and of the digits that go to them. */
export const VIEWS = ["overview", "work", "ask", "policy", "settings"] as const;

/** One destination of the dashboard. */
export type View = (typeof VIEWS)[number];

/** Where the page is. */
export interface Route {
    view: View;
    /** The parts after the destination: `#work/k-1` has `["k-1"]`. */
    path: readonly string[];
    /** The filters and the search of the destination's list. */
    query: Readonly<Record<string, string>>;
    /** The address names no destination, or a part of it cannot be read. `view` is then the Overview. */
    invalid: boolean;
}

/** Where the first word of an address leads. */
interface Named {
    view: View;
    path?: string[];
}

/** The destination for each first word of an address. An older link keeps its meaning. */
const NAMES = new Map<string, Named>([
    ["", { view: "overview" }],
    ["overview", { view: "overview" }],
    ["work", { view: "work" }],
    ["ask", { view: "ask" }],
    ["policy", { view: "policy" }],
    ["settings", { view: "settings" }],
    // Before the Work destination, a Ticket was `#tickets/<id>` and the queues a view of their own.
    ["tickets", { view: "work" }],
    ["queues", { view: "overview", path: ["recovery"] }],
]);

const NOWHERE: Route = { view: "overview", path: [], query: {}, invalid: true };

/** Reads an address. A part that is not valid percent-encoding, or an unknown destination, answers `invalid`. */
export const parseRoute = (hash: string): Route => {
    const [before = "", after = ""] = hash.replace(/^#/, "").split("?", 2);
    const [name = "", ...rest] = before.split("/");
    const known = NAMES.get(name);

    if (known === undefined) return NOWHERE;

    try {
        return {
            view: known.view,
            path: [...(known.path ?? []), ...rest].flatMap((part) =>
                part === "" ? [] : [decodeURIComponent(part)]
            ),
            query: Object.fromEntries(new URLSearchParams(after)),
            invalid: false,
        };
    } catch {
        return NOWHERE;
    }
};

/** What an address is made from: the destination, its parts, and its filters. An empty filter is left out. */
export interface Target {
    view: View;
    path?: readonly string[];
    query?: Readonly<Record<string, string | undefined>>;
}

/** The address of a target, for a link. */
export const hrefOf = ({ view, path = [], query = {} }: Target): string => {
    const parts = [view, ...path.map((part) => encodeURIComponent(part))];
    const filters = new URLSearchParams();

    for (const [key, value] of Object.entries(query))
        if (value !== undefined && value !== "") filters.set(key, value);

    const tail = filters.toString();

    return `#${parts.join("/")}${tail === "" ? "" : `?${tail}`}`;
};

/** The address of a destination, or of one part of it (a Ticket, a conversation, a section, a tab). */
export const href = (view: View, ...path: string[]): string =>
    hrefOf({ view, path });

const subscribe = (notify: () => void) => {
    addEventListener("hashchange", notify);

    return () => removeEventListener("hashchange", notify);
};

let parsed: { hash: string; route: Route } | undefined;

const current = (): Route => {
    if (parsed?.hash !== location.hash)
        parsed = { hash: location.hash, route: parseRoute(location.hash) };

    return parsed.route;
};

/** Where the page is now. The same address answers the same object, so an effect can depend on it. */
export const useRoute = (): Route => useSyncExternalStore(subscribe, current);

/**
 * Go to a target. `replace` changes the address without a new step of the browser's history: for a search field,
 * where Back must not step through each letter.
 */
export const navigate = (target: Target, replace = false): void => {
    const next = hrefOf(target);

    if (next === location.hash) return;

    if (!replace) {
        location.hash = next;

        return;
    }

    history.replaceState(history.state, "", next);
    dispatchEvent(new HashChangeEvent("hashchange"));
};

/** Go to a destination, or to one part of it. */
export const go = (view: View, ...path: string[]): void =>
    navigate({ view, path });

/**
 * One filter of a list, kept in the address: `const [state, setState] = useUrlState("state", "open")`. The value
 * is the fallback while the address does not name it, and naming the fallback removes it from the address. A
 * change keeps the destination, its parts and the other filters. `replace` is for text a person types.
 */
export const useUrlState = (
    key: string,
    fallback = "",
    replace = false
): [string, (value: string) => void] => {
    const route = useRoute();

    const set = useCallback(
        (value: string) => {
            const now = current();

            navigate(
                {
                    view: now.view,
                    path: now.path,
                    query: {
                        ...now.query,
                        [key]: value === fallback ? undefined : value,
                    },
                },
                replace
            );
        },
        [key, fallback, replace]
    );

    return [route.query[key] ?? fallback, set];
};

/** A value of a closed set from the address: a value outside the set reads as the fallback. */
export const oneOf = <Value extends string>(
    allowed: readonly Value[],
    value: string,
    fallback: Value
): Value => allowed.find((candidate) => candidate === value) ?? fallback;

// The part of a view that a link asked for, until that part is on the page.
let wanted: string | undefined;

const show = (id: string): boolean => {
    const part = document.getElementById(id);

    if (part === null) return false;

    part.scrollIntoView?.({ block: "start" });
    part.focus({ preventScroll: true });

    return true;
};

/** Go to a destination and bring one part of it, by its element id, into sight and focus. */
export const goToPart = (view: View, id: string): void => {
    wanted = id;
    go(view);

    if (show(id)) wanted = undefined;
};

/** Bring this part into sight when a link asked for it before the part was on the page. */
export const usePart = (id: string): void => {
    useEffect(() => {
        if (wanted === id && show(id)) wanted = undefined;
    });
};
