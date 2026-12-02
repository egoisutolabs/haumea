// Owns the time that passes on the page: one clock that every "waits 2 min" and every running time reads, so
// they tick together and one timer serves the page. A wait that is late shows in red.
import { useSyncExternalStore } from "react";
import { span } from "@/lib/format";
import { cn } from "@/lib/utils";

const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;

const subscribe = (listener: () => void) => {
    listeners.add(listener);

    timer ??= setInterval(() => {
        now = Date.now();

        for (const each of listeners) each();
    }, 1000);

    return () => {
        listeners.delete(listener);

        if (listeners.size === 0 && timer !== undefined) {
            clearInterval(timer);
            timer = undefined;
        }
    };
};

/** The time now, read again each second while something on the page shows it. */
export const useNow = (): number =>
    useSyncExternalStore(
        subscribe,
        () => now,
        () => now
    );

/** How long something has lasted since `since`, ticking: "14 s", "2 min". */
export const Elapsed = ({
    since,
    className,
}: {
    since: number;
    className?: string;
}) => {
    const at = useNow();

    return <span className={className}>{span(Math.max(0, at - since))}</span>;
};

/**
 * How long an entry waits: "waits 40 s", and for one that waits too long "waits 22 min, late" in red. The time
 * ticks. Nothing for an entry with no time.
 */
export const Waits = ({
    since,
    late = false,
    className,
}: {
    since: number;
    late?: boolean;
    className?: string;
}) => {
    const at = useNow();

    if (since === 0) return null;

    return (
        <span
            data-late={late ? "" : undefined}
            className={cn(
                "whitespace-nowrap",
                late ? "font-medium text-fault" : "text-ink-3",
                className
            )}
        >
            waits {span(Math.max(0, at - since))}
            {late && ", late"}
        </span>
    );
};
