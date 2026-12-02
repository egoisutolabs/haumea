// Owns the one jsdom gap of the whole app's tests: jsdom has no `matchMedia`, and the theme reads it at import.
// Import this file before the app.

/** A system theme that is light and never changes: what the theme reads, and no more. */
const never = (query: string): MediaQueryList => {
    const list = new EventTarget();

    return Object.assign(list, {
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
    });
};

globalThis.matchMedia ??= never;
