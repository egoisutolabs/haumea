// Owns the trace as bars on one time axis, over ui-sdk's Waterfall: the layout of a trace whose calls have a
// start and an end. Each step is a row; a call has a bar as long as it took, and the part of it that waited for
// a person's Approval is drawn apart. A row opens in place, under itself.
import {
    Waterfall,
    WaterfallAxis,
    WaterfallBar,
    WaterfallCell,
    WaterfallColumnHeader,
    WaterfallHeaderRow,
    WaterfallRow,
    WaterfallRowHeader,
    WaterfallTick,
    type WaterfallData,
} from "@ui-sdk/react/waterfall";
import { ChevronRight } from "lucide-react";
import { Dot } from "@/components/state";
import {
    nameOf,
    StepDetail,
    StepLine,
    toneOf,
    type TraceFacts,
} from "@/components/trace/row";
import {
    durationOf,
    type Span,
    type Step,
    took,
} from "@/components/trace/steps";
import { cn } from "@/lib/utils";

// One template for the header and every row: the step, how long it took, and its place in time. A narrow trace
// (a phone, a narrow panel) has no room for the axis: the duration column says the same in a word.
const COLUMNS =
    "grid grid-cols-[minmax(0,1fr)_4rem] @xl:grid-cols-[minmax(0,1fr)_4rem_minmax(8rem,32%)] gap-x-3";

const BARS = {
    done: "bg-ink-2",
    fault: "bg-fault",
    live: "bg-signal",
    act: "bg-signal",
    late: "bg-fault",
    quiet: "bg-ink-3",
} as const;

/** The share of a call's time that it waited for its Approval, as a percentage of its bar. */
const waited = (step: Step, span: Span): number => {
    const approval = step.kind === "call" ? step.record?.approval : undefined;

    if (
        approval?.askedAt === undefined ||
        approval.settledAt === undefined ||
        span.duration === 0
    )
        return 0;

    return Math.min(
        100,
        ((approval.settledAt - approval.askedAt) / span.duration) * 100
    );
};

/**
 * The trace as a waterfall. `spans` places each step in time; `open` is the key of the step that is open, and
 * `onOpen` opens or closes one.
 */
export const TraceWaterfall = ({
    steps,
    spans,
    facts,
    open,
    onOpen,
}: {
    steps: readonly Step[];
    spans: ReadonlyMap<string, Span>;
    facts: TraceFacts;
    open: string;
    onOpen: (key: string) => void;
}) => {
    const items: WaterfallData = steps.map((step) => {
        const span = spans.get(step.key);

        return {
            value: step.key,
            label: nameOf(step),
            start: span?.start ?? 0,
            duration: span?.duration ?? 0,
        };
    });

    return (
        <>
            <Waterfall
                aria-label="What happened"
                items={items}
                value={open === "" ? null : open}
                onValueChange={(next) => onOpen(next ?? "")}
                format={took}
                getBarLabel={(item, { start, duration }) =>
                    spans.get(item.value)?.timed === true
                        ? `Starts ${start} after the first call, takes ${duration}`
                        : "No time is recorded for this step"
                }
                className="min-w-0 text-sm"
            >
                <WaterfallHeaderRow
                    className={cn(
                        COLUMNS,
                        "border-b border-line pb-1 text-xs text-ink-3"
                    )}
                >
                    <WaterfallColumnHeader className="pl-7 text-left font-normal">
                        Step
                    </WaterfallColumnHeader>
                    <WaterfallColumnHeader className="text-right font-normal">
                        Took
                    </WaterfallColumnHeader>
                    <WaterfallColumnHeader
                        aria-label="Time, from the first call"
                        className="relative hidden h-4 font-normal @xl:block"
                    >
                        <WaterfallAxis
                            maxTicks={3}
                            className="absolute inset-0 tabular-nums"
                        >
                            {({ ticks }) =>
                                // The last tick would stand past the edge: the bars say where the trace ends.
                                // A trace of a few milliseconds has ticks that read the same: each time shows once.
                                ticks
                                    .filter(
                                        (tick, index) =>
                                            tick.position < 90 &&
                                            ticks[index - 1]?.label !==
                                                tick.label
                                    )
                                    .map((tick) => (
                                        <WaterfallTick
                                            key={tick.time}
                                            time={tick.time}
                                            className="absolute top-0 left-(--waterfall-tick) border-l border-line-strong pl-1 leading-4 whitespace-nowrap"
                                        >
                                            {tick.label}
                                        </WaterfallTick>
                                    ))
                            }
                        </WaterfallAxis>
                    </WaterfallColumnHeader>
                </WaterfallHeaderRow>
                {steps.map((step) => {
                    const span = spans.get(step.key);
                    const shown = step.key === open;
                    const tone = toneOf(step);

                    return [
                        <WaterfallRow
                            key={step.key}
                            value={step.key}
                            data-step={step.key}
                            data-open={shown ? "" : undefined}
                            // A press on the open row closes it: the grid only tells of a new selection.
                            onClick={() => shown && onOpen("")}
                            className={cn(
                                COLUMNS,
                                "cursor-default scroll-mt-16 items-baseline rounded-sm px-1.5 py-1 transition-colors outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-signal data-selected:bg-hover"
                            )}
                        >
                            <WaterfallRowHeader className="flex min-w-0 items-baseline gap-2 text-left font-normal">
                                <ChevronRight
                                    aria-hidden="true"
                                    className={cn(
                                        "size-3.5 shrink-0 translate-y-0.5 text-ink-3 transition-[rotate] duration-(--fast)",
                                        shown && "rotate-90"
                                    )}
                                />
                                <Dot
                                    tone={tone}
                                    className="shrink-0 self-center"
                                />
                                <StepLine step={step} facts={facts} />
                            </WaterfallRowHeader>
                            <WaterfallCell className="text-right text-xs text-ink-3 tabular-nums">
                                {(step.kind === "call"
                                    ? durationOf(step.record)
                                    : undefined) ?? ""}
                            </WaterfallCell>
                            <WaterfallBar
                                data-timed={
                                    span?.timed === true ? "" : undefined
                                }
                                className="relative hidden h-4 self-center @xl:block"
                            >
                                {span?.timed === true && (
                                    <span
                                        aria-hidden="true"
                                        className={cn(
                                            "absolute inset-y-1 left-(--waterfall-start) w-(--waterfall-size) min-w-[3px] overflow-hidden rounded-[2px]",
                                            BARS[tone]
                                        )}
                                    >
                                        {/* The wait for a person, before the tool ran. */}
                                        <span
                                            data-slot="trace-wait"
                                            style={{
                                                width: `${waited(step, span)}%`,
                                            }}
                                            className="absolute inset-y-0 left-0 bg-signal-soft ring-1 ring-signal ring-inset"
                                        />
                                    </span>
                                )}
                            </WaterfallBar>
                        </WaterfallRow>,
                        shown && (
                            <div
                                key={`${step.key}:detail`}
                                role="row"
                                data-slot="trace-detail"
                                className="animate-arrive"
                            >
                                <div
                                    role="gridcell"
                                    aria-colspan={3}
                                    className="px-1.5 pt-2 pb-4 pl-8"
                                >
                                    <StepDetail step={step} facts={facts} />
                                </div>
                            </div>
                        ),
                    ];
                })}
            </Waterfall>
            {steps.some((step) => {
                const span = spans.get(step.key);

                return span !== undefined && waited(step, span) > 0;
            }) && (
                <p
                    data-slot="trace-legend"
                    className="hidden items-center justify-end gap-x-4 pt-2 text-xs text-ink-3 @xl:flex"
                >
                    <span className="flex items-center gap-1.5">
                        <span className="h-2 w-5 rounded-[2px] bg-signal-soft ring-1 ring-signal ring-inset" />
                        waited for a person
                    </span>
                    <span className="flex items-center gap-1.5">
                        <span className="h-2 w-5 rounded-[2px] bg-ink-2" />
                        the tool ran
                    </span>
                </p>
            )}
        </>
    );
};
