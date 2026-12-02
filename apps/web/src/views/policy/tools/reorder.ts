// Owns moving a tool rule to another place with the pointer or the keyboard. The pointer follows ui-sdk's
// `bindDrag`: the rule is dropped where the pointer is when it lifts, and Escape puts it back. On the handle, the
// arrow keys move the rule one place, and Home and End to either end.
import { bindDrag, dragThreshold } from "@ui-sdk/core";
import {
    type KeyboardEvent,
    type PointerEvent,
    useEffect,
    useRef,
    useState,
} from "react";

/** A move that the pointer proposes: the rule at `from` would land at `to`. */
export interface Dragging {
    from: number;
    to: number;
}

/** Where a key takes the rule at `index` of a list whose last place is `last`. */
type Step = (index: number, last: number) => number;

const KEYS = new Map<string, Step>([
    ["ArrowUp", (index) => index - 1],
    ["ArrowDown", (index) => index + 1],
    ["Home", () => 0],
    ["End", (_index, last) => last],
]);

/**
 * The handles of a list of `count` rows inside the element `list`, whose rows carry `data-row`. `onMove` gets
 * the place a row leaves and the place it lands at. `dragging` is the move the pointer proposes now; `said` is
 * the last move in words, for a screen reader.
 */
export const useReorder = (
    count: number,
    onMove: (from: number, to: number) => void
) => {
    const list = useRef<HTMLUListElement>(null);
    const stop = useRef<(() => void) | undefined>(undefined);
    const [dragging, setDragging] = useState<Dragging | undefined>();
    const [said, setSaid] = useState("");
    // The handle that keeps the focus after its row moved, by the row's new place.
    const focus = useRef<number | undefined>(undefined);

    useEffect(() => () => stop.current?.(), []);

    useEffect(() => {
        if (focus.current === undefined) return;

        list.current
            ?.querySelectorAll<HTMLElement>("[data-handle]")
            [focus.current]?.focus();
        focus.current = undefined;
    });

    const move = (from: number, to: number) => {
        if (to < 0 || to >= count || to === from) return;

        onMove(from, to);
        setSaid(`Rule ${from + 1} moved to position ${to + 1} of ${count}.`);
    };

    const handle = (index: number) => ({
        "data-handle": "",
        onPointerDown: (event: PointerEvent<HTMLElement>) => {
            if (event.button !== 0 || list.current === null) return;

            // Where each row is when the drag starts: the rows do not move until the drop.
            const middles = Array.from(
                list.current.querySelectorAll<HTMLElement>("[data-row]"),
                (row) => {
                    const box = row.getBoundingClientRect();

                    return box.top + box.height / 2;
                }
            );

            let to = index;

            stop.current?.();
            stop.current = bindDrag(event.currentTarget, event.nativeEvent, {
                threshold: dragThreshold,
                cancelOnEscape: true,
                onStart: () => setDragging({ from: index, to: index }),
                onMove: ({ y }) => {
                    // The place among the other rows: after each one whose middle the pointer passed.
                    to = middles.filter(
                        (middle, at) => at !== index && middle < y
                    ).length;
                    setDragging({ from: index, to });
                },
                onEnd: (_event, canceled) => {
                    setDragging(undefined);

                    if (!canceled) move(index, to);
                },
            });
        },
        onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
            const to = KEYS.get(event.key)?.(index, count - 1);

            if (to === undefined) return;

            event.preventDefault();

            if (to < 0 || to >= count) return;

            focus.current = to;
            move(index, to);
        },
    });

    return { list, handle, dragging, said, move };
};
