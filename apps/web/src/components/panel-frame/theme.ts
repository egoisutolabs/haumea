// Owns the theme a plugin's frame gets from the page: the names of the page's own colors and fonts with their
// values now, read from the document, and read again when the theme changes. A frame cannot read them itself:
// it is sandboxed, with an origin of its own.
import { useSyncExternalStore } from "react";
import { type FrameTheme } from "@/lib/api/frame-message";

/** The tokens a frame gets, by the name of each in the message and the custom property it comes from. */
const TOKENS = {
    canvas: "--canvas",
    surface: "--surface",
    sunken: "--sunken",
    ink: "--ink",
    ink2: "--ink-2",
    ink3: "--ink-3",
    line: "--line",
    signal: "--signal",
    fault: "--fault",
    fontSans: "--font-sans",
    fontMono: "--font-mono",
} as const;

const read = (): string => {
    const root = document.documentElement;
    const style = getComputedStyle(root);

    const theme: FrameTheme = {
        scheme: root.classList.contains("dark") ? "dark" : "light",
        ...Object.fromEntries(
            Object.entries(TOKENS).map(([name, property]) => [
                name,
                style.getPropertyValue(property).trim(),
            ])
        ),
    };

    return JSON.stringify(theme);
};

// The theme is a class of the root element (`lib/theme.ts`): a change of the class is a change of the theme.
const subscribe = (notify: () => void) => {
    const observer = new MutationObserver(notify);

    observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class"],
    });

    return () => observer.disconnect();
};

/** The page's theme as a frame gets it. It changes when the person, or the system, changes the theme. */
export const useFrameTheme = (): FrameTheme => {
    // One text for each theme, so the store answers the same value until the theme changes.
    const text = useSyncExternalStore(subscribe, read);

    // SAFETY: `read` made the text from a `FrameTheme` in this file.
    return JSON.parse(text) as FrameTheme;
};
