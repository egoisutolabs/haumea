// Owns the trace as rows on a line, over ui-sdk's Timeline: the layout of a trace whose calls have no times.
// Each step is one row that opens in place.
import {
    Timeline,
    TimelineDescription,
    TimelineItem,
    TimelineMarker,
    TimelineTitle,
} from "@ui-sdk/react/timeline";
import { ChevronRight } from "lucide-react";
import {
    nameOf,
    StepDetail,
    StepLine,
    toneOf,
    type TraceFacts,
} from "@/components/trace/row";
import { durationOf, type Step } from "@/components/trace/steps";
import { type Tone } from "@/lib/words/tones";
import { cn } from "@/lib/utils";

const MARKS: Record<Tone, string> = {
    act: "bg-signal",
    late: "bg-fault",
    live: "bg-signal",
    done: "bg-ink-2",
    quiet: "border border-ink-3 bg-canvas",
    fault: "bg-fault",
};

/** The trace as a timeline. `open` is the key of the step that is open, and `onOpen` opens or closes one. */
export const TraceTimeline = ({
    steps,
    facts,
    open,
    onOpen,
}: {
    steps: readonly Step[];
    facts: TraceFacts;
    open: string;
    onOpen: (key: string) => void;
}) => (
    <Timeline aria-label="What happened" className="min-w-0">
        {steps.map((step) => {
            const shown = step.key === open;

            const duration =
                step.kind === "call" ? durationOf(step.record) : undefined;

            return (
                <TimelineItem
                    key={step.key}
                    value={step.key}
                    data-step={step.key}
                    data-open={shown ? "" : undefined}
                    className="relative grid scroll-mt-16 grid-cols-[1rem_minmax(0,1fr)] gap-x-2 rounded-sm pb-1 outline-offset-4 last:pb-0"
                >
                    <TimelineMarker
                        className={cn(
                            "mt-[11px] size-2 justify-self-center rounded-full",
                            MARKS[toneOf(step)]
                        )}
                    />
                    <span
                        aria-hidden="true"
                        className="absolute top-6 bottom-0 left-[7.5px] w-px bg-line [[data-slot=timeline-item]:last-child_&]:hidden"
                    />
                    <div className="min-w-0">
                        <TimelineTitle render={<div />} className="min-w-0">
                            <button
                                type="button"
                                aria-expanded={shown}
                                aria-label={
                                    shown
                                        ? `Close ${nameOf(step)}`
                                        : `Open ${nameOf(step)}`
                                }
                                onClick={() => onOpen(shown ? "" : step.key)}
                                className={cn(
                                    "group flex w-full min-w-0 items-baseline gap-1.5 rounded-sm px-1.5 py-1 text-left text-sm transition-colors hover:bg-hover",
                                    shown && "bg-hover"
                                )}
                            >
                                <ChevronRight
                                    aria-hidden="true"
                                    className={cn(
                                        "size-3.5 shrink-0 translate-y-0.5 text-ink-3 transition-[rotate] duration-(--fast)",
                                        shown && "rotate-90"
                                    )}
                                />
                                <StepLine step={step} facts={facts} />
                                {duration !== undefined && (
                                    <span className="shrink-0 text-xs text-ink-3 tabular-nums">
                                        {duration}
                                    </span>
                                )}
                            </button>
                        </TimelineTitle>
                        {shown && (
                            <TimelineDescription
                                render={<div />}
                                className="min-w-0 animate-arrive px-1.5 pt-2 pb-3 pl-7"
                            >
                                <StepDetail step={step} facts={facts} />
                            </TimelineDescription>
                        )}
                    </div>
                </TimelineItem>
            );
        })}
    </Timeline>
);
