// Owns the scroll of a conversation. While a person is at the end, what arrives stays in sight. A person who
// scrolled up to read is left there: the page counts what arrived and offers one jump to it.
import { useCallback, useEffect, useRef, useState } from "react";

/** How near the end, in pixels, still counts as being at the end. */
const NEAR = 96;

/**
 * Follows the end of a scroller. `count` is how many messages the conversation holds; `moving` changes whenever
 * something at the end grows (the text the agent writes now); `place` names the conversation, so another one
 * starts at its end.
 */
export const useFollow = (count: number, moving: string, place: string) => {
    const scroller = useRef<HTMLDivElement>(null);
    const atEnd = useRef(true);
    const seen = useRef({ place, count });
    const [unseen, setUnseen] = useState(0);

    const toEnd = useCallback((smooth: boolean) => {
        const element = scroller.current;

        if (element === null) return;

        // A person who asked for less motion gets the new message in sight at once, without a slide.
        const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

        element.scrollTo?.({
            top: element.scrollHeight,
            behavior: smooth && !calm ? "smooth" : "auto",
        });
        atEnd.current = true;
        setUnseen(0);
    }, []);

    const onScroll = () => {
        const element = scroller.current;

        if (element === null) return;

        atEnd.current =
            element.scrollHeight - element.scrollTop - element.clientHeight <=
            NEAR;

        if (atEnd.current) setUnseen(0);
    };

    useEffect(() => {
        const before = seen.current;

        seen.current = { place, count };

        // Another conversation opens at its end, whatever the last one's place was.
        if (before.place !== place) {
            toEnd(false);

            return;
        }

        if (atEnd.current) {
            toEnd(true);

            return;
        }

        if (count > before.count)
            setUnseen((old) => old + count - before.count);
    }, [count, moving, place, toEnd]);

    return { scroller, onScroll, unseen, jump: () => toEnd(true) };
};
