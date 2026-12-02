// Owns the questions a layout asks of the screen from script: is it wide enough for two columns, and is it a
// phone, where a row of choices becomes one select? Everything else of the responsive layout is CSS.
import { useSyncExternalStore } from "react";

/** From this width a list and its detail stand side by side. */
export const WIDE = "(min-width: 1280px)";

/** Below Tailwind's `sm`: a phone held upright. */
export const PHONE = "(max-width: 639px)";

/** Whether the screen matches a media query now. It follows the screen as it changes. */
export const useMedia = (query: string): boolean =>
    useSyncExternalStore(
        (notify) => {
            const list = matchMedia(query);

            list.addEventListener("change", notify);

            return () => list.removeEventListener("change", notify);
        },
        () => matchMedia(query).matches
    );
