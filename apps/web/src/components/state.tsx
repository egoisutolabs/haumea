// Owns the one sign of a state on every view: a mark in the tone of the state, and the word a person reads for
// it. The word comes from `lib/words/states.ts` and the tone from `lib/words/tones.ts`; nothing else colors a state.
// The three meanings a person must tell apart at a glance differ in shape as well as in color: what needs them is
// a dot in a ring, what is wrong is a diamond, what is fine or done is a plain dot.
import type { ReactNode } from "react";
import { type StateFamily, stateWord } from "@/lib/words/states";
import { type Tone, stateTone } from "@/lib/words/tones";
import { cn } from "@/lib/utils";

const MARKS: Record<Tone, string> = {
    // Needs you: the accent, with a ring around it.
    act: "size-1.5 rounded-full bg-signal ring-2 ring-signal/30",
    // Needs you, and has waited too long: the same shape in red.
    late: "size-1.5 rounded-full bg-fault ring-2 ring-fault/35",
    live: "size-2 rounded-full bg-signal",
    done: "size-1.5 rounded-full bg-ink-2",
    quiet: "size-2 rounded-full border border-ink-3",
    // Wrong: a diamond, so it is no dot of another color.
    fault: "size-[7px] rotate-45 rounded-[1.5px] bg-fault",
};

/** The mark of a tone. A `live` mark has a ring that pulses: the thing it stands for runs now. */
export const Dot = ({
    tone,
    className,
}: {
    tone: Tone;
    className?: string;
}) => (
    <span
        aria-hidden="true"
        data-tone={tone}
        className={cn(
            "relative inline-flex size-2.5 shrink-0 items-center justify-center",
            className
        )}
    >
        {tone === "live" && (
            <span className="absolute inset-0 animate-pulse-ring rounded-full bg-signal" />
        )}
        <span className={cn("relative", MARKS[tone])} />
    </span>
);

/**
 * A state as a mark and a word: `<State family="ended" state="completed" />`. Children replace the word, and
 * `tone` replaces the tone of the state, for a line that is not one recorded state.
 */
export const State = ({
    family,
    state,
    tone,
    children,
    className,
}: {
    family?: StateFamily;
    state?: string;
    tone?: Tone;
    children?: ReactNode;
    className?: string;
}) => {
    const shown =
        tone ??
        (family === undefined || state === undefined
            ? "quiet"
            : stateTone(family, state));

    return (
        <span
            data-slot="state"
            data-tone={shown}
            className={cn(
                "inline-flex items-baseline gap-1.5 text-sm whitespace-nowrap",
                shown === "fault" || shown === "late"
                    ? "font-medium text-fault"
                    : shown === "act" || shown === "live"
                      ? "font-medium text-ink"
                      : shown === "quiet"
                        ? "text-ink-2"
                        : "text-ink",
                className
            )}
        >
            <Dot tone={shown} className="translate-y-[-1px] self-center" />
            <span>
                {children ??
                    (family === undefined || state === undefined
                        ? state
                        : stateWord(family, state))}
            </span>
        </span>
    );
};
