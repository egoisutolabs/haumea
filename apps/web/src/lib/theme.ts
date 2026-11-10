// The page's theme: the system's setting, or the person's own choice, kept in this browser. It is applied from the
// app's script, not an inline one: the dashboard's content security policy runs no inline script.
import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";

const KEY = "haumea.theme";

const THEMES: readonly Theme[] = ["system", "light", "dark"];

const system = matchMedia("(prefers-color-scheme: dark)");

const listeners = new Set<() => void>();

const stored = (): Theme => {
    const value = localStorage.getItem(KEY);

    return THEMES.find((theme) => theme === value) ?? "system";
};

const apply = () => {
    const theme = stored();

    document.documentElement.classList.toggle(
        "dark",
        theme === "dark" || (theme === "system" && system.matches)
    );
};

/** Apply the stored theme now, and again whenever the system's setting changes. */
export const startTheme = (): void => {
    apply();
    system.addEventListener("change", apply);
};

export const setTheme = (theme: Theme): void => {
    localStorage.setItem(KEY, theme);
    apply();

    for (const notify of listeners) notify();
};

/** The next theme of the switch: system, light, dark, and system again. */
export const nextTheme = (theme: Theme): Theme =>
    THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length] ?? "system";

const subscribe = (notify: () => void) => {
    listeners.add(notify);

    return () => listeners.delete(notify);
};

export const useTheme = (): Theme => useSyncExternalStore(subscribe, stored);
