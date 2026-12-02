// Owns the trace of a piece of work as a tree on one time axis (ui-sdk's `waterfall`): each request, under it the
// model turns it caused, under a turn its tool calls, and under a call the time it waited for a person, hatched,
// apart from the time its tool ran. One span is selected: what it took in, what it gave out, the rule and the
// Approval show beside the tree on a wide screen and under it on a narrow one. The axis is honest: it runs from
// the first request to the last thing recorded, so one call of 2 ms is a short bar where it happened, never a
// bar across the page; each row says its clock time and its length in figures. The axis zooms.
import {
    visibleWaterfallRows,
    Waterfall,
    WaterfallAxis,
    WaterfallBar,
    WaterfallCell,
    WaterfallColumnHeader,
    WaterfallHeaderRow,
    WaterfallIndicator,
    WaterfallRow,
    WaterfallRowHeader,
    type WaterfallData,
} from "@ui-sdk/react/waterfall";
import { ChevronRight, Minus, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Prose } from "@/components/markdown";
import { StepDetail, type TraceFacts } from "@/components/trace/row";
import { type Step, took } from "@/components/trace/steps";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { type Span } from "@/lib/api";
import { useUrlState } from "@/lib/route";
import { cn } from "@/lib/utils";
import { type Tone, stateTone } from "@/lib/words/tones";
import { stateWord } from "@/lib/words/states";

type Item = WaterfallData[number];

/** The key of the address that names the selected span: the id of a call, or of another span. */
const STEP = "step";

/** The tone of a span: of its call's state, of its Report's, of a wait that still waits. */
const toneOf = (span: Span): Tone => {
    if (span.kind === "wait") return span.state === "pending" ? "act" : "quiet";

    if (span.kind === "call" || span.kind === "run")
        return stateTone("call", span.state ?? "");

    if (span.kind === "report") return stateTone("report", span.state ?? "");

    return "quiet";
};

/** The word beside a span's name: what came of a call, how a wait ended, what a Report said. */
const wordOf = (span: Span): string | undefined => {
    if (span.kind === "call") return stateWord("call", span.state ?? "");

    if (span.kind === "wait")
        return span.state === "pending"
            ? undefined
            : stateWord("approval", span.state ?? "");

    if (span.kind === "report") return stateWord("report", span.state ?? "");

    return undefined;
};

/** The bar of a span on the axis: a wait is hatched, a failure red, a turn a thin line, a request a frame. */
const BARS: Record<Span["kind"], (tone: Tone) => string> = {
    request: () => "inset-y-[5px] border border-line-strong",
    turn: () => "inset-y-[7px] bg-line-strong",
    call: (tone) =>
        tone === "fault"
            ? "inset-y-1 bg-fault"
            : tone === "live" || tone === "act"
              ? "inset-y-1 bg-signal"
              : "inset-y-1 bg-ink-2",
    wait: () => "inset-y-1 hatched",
    run: (tone) =>
        tone === "fault" ? "inset-y-1 bg-fault" : "inset-y-1 bg-ink-2",
    report: (tone) =>
        tone === "fault" ? "inset-y-1 bg-fault" : "inset-y-1 bg-ink-3",
};

/** The spans as the items of a waterfall, with times in milliseconds from `origin`. */
const itemsOf = (spans: readonly Span[], origin: number, end: number) => {
    const under = (parent: string | undefined): Item[] =>
        spans.flatMap((span): Item[] => {
            if (span.parent !== parent) return [];

            const start = (span.startedAt ?? origin) - origin;
            // A span that has not ended runs until now, the end of the axis.
            const stop = (span.endedAt ?? end) - origin;
            const children = under(span.id);

            const item: Item = {
                value: span.id,
                label: span.label,
                start,
                duration:
                    span.startedAt === undefined
                        ? 0
                        : Math.max(0, stop - start),
            };

            // A span without spans under it is a leaf: the tree shows no arrow for it.
            return [children.length === 0 ? item : { ...item, children }];
        });

    return under(undefined);
};

/** A clock time with seconds: a trace is read in seconds. */
const at = (time: number | undefined): string =>
    time === undefined
        ? ""
        : new Date(time).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
          });

/** How long a span took, or that it still runs. Nothing for a span without a time. */
const lengthOf = (span: Span): string => {
    if (span.startedAt === undefined) return "";

    if (span.endedAt === undefined)
        return span.kind === "wait" ? "waits" : "runs";

    const length = span.endedAt - span.startedAt;

    // A span with no length of its own says none: "0 ms" would be a figure nobody measured.
    return span.kind === "report" || length === 0
        ? ""
        : `${span.inferred === true ? "about " : ""}${took(length)}`;
};

/** What stands beside the tree for the selected span. */
const Selected = ({
    span,
    step,
    facts,
}: {
    span: Span;
    step: Step | undefined;
    facts: TraceFacts;
}) => (
    <aside
        data-slot="trace-selected"
        aria-label={`Selected: ${span.label}`}
        className="min-w-0 space-y-3 rounded-lg border border-line bg-surface p-4"
    >
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3
                className={cn(
                    "text-md font-medium",
                    (span.kind === "call" ||
                        span.kind === "run" ||
                        span.kind === "wait") &&
                        "font-mono text-base"
                )}
            >
                {span.kind === "wait" || span.kind === "run"
                    ? `${step?.kind === "call" ? step.name : ""}: ${span.label}`
                    : span.label}
            </h3>
            {wordOf(span) !== undefined && (
                <State tone={toneOf(span)}>{wordOf(span)}</State>
            )}
            <span className="ml-auto text-xs text-ink-3">
                {[at(span.startedAt), lengthOf(span)]
                    .filter((part) => part !== "")
                    .join(" · ")}
            </span>
        </div>
        {span.inferred === true && (
            <p className="text-xs text-ink-3">
                haumea records no time for a model turn. This span runs from
                what came before it to its first call.
            </p>
        )}
        {step !== undefined ? (
            <StepDetail step={step} facts={facts} />
        ) : span.text !== undefined && span.text !== "" ? (
            span.kind === "request" ? (
                <pre className="max-h-72 overflow-auto rounded-md bg-sunken p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                    {span.text}
                </pre>
            ) : (
                <Prose text={span.text} className="text-sm" />
            )
        ) : (
            <p className="text-sm text-ink-3">
                {span.kind === "turn"
                    ? "The agent wrote nothing in this turn: it only called tools."
                    : "Nothing more is recorded for this span."}
            </p>
        )}
    </aside>
);

const COLUMNS =
    "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 @xl:grid-cols-[minmax(0,5fr)_5.5rem_minmax(0,4fr)]";

/**
 * The trace of `spans`. `steps` are the steps of the history (`stepsOf`): the selected call shows its step's
 * input, output, rule and Approval. `now` ends the axis for work that still runs.
 */
export const TraceTree = ({
    spans,
    steps,
    facts,
    now,
}: {
    spans: readonly Span[];
    steps: readonly Step[];
    facts: TraceFacts;
    now: number;
}) => {
    const [chosen, setChosen] = useUrlState(STEP, "", true);

    const times = spans.flatMap((span) => [
        ...(span.startedAt === undefined ? [] : [span.startedAt]),
        ...(span.endedAt === undefined ? [] : [span.endedAt]),
    ]);

    const origin = times.length === 0 ? now : Math.min(...times);

    const running = spans.some(
        (span) => span.startedAt !== undefined && span.endedAt === undefined
    );

    const end = Math.max(running ? now : origin, ...times, origin + 1);
    const full: [number, number] = [0, end - origin];

    const items = useMemo(
        () => itemsOf(spans, origin, end),
        [spans, origin, end]
    );

    // Everything is open at first: a trace is short, and a person came to read it.
    const [expanded, setExpanded] = useState<string[] | undefined>();
    const open = expanded ?? spans.map((span) => span.id);
    const [range, setRange] = useState<[number, number] | undefined>();
    const shown = range ?? full;

    const byId = new Map(spans.map((span) => [span.id, span]));

    // The address names a call by its id, as a link of the evidence does, or any span by its own.
    const selected =
        spans.find(
            (span) =>
                span.id === chosen ||
                (span.kind === "call" && span.callId === chosen)
        ) ?? undefined;

    const stepOf = (span: Span): Step | undefined =>
        span.callId === undefined
            ? undefined
            : steps.find(
                  (step) => step.kind === "call" && step.id === span.callId
              );

    /** Zoom about the middle of what shows, inside the whole. */
    const zoom = (factor: number) => {
        const [from, to] = shown;
        const half = Math.min(((to - from) * factor) / 2, full[1] / 2);
        const center = selected?.startedAt ?? origin + (from + to) / 2;

        const middle = Math.min(
            Math.max(center - origin, half),
            full[1] - half
        );

        setRange(
            half * 2 >= full[1] ? undefined : [middle - half, middle + half]
        );
    };

    const rows = visibleWaterfallRows(items, open);
    const zoomed = range !== undefined;

    return (
        <div
            data-slot="trace-tree"
            className="grid min-w-0 gap-4 @5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] @5xl:items-start"
        >
            <div className="min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs text-ink-3">
                    <span>
                        {at(origin)} to {at(end)} · {took(end - origin)}
                        {zoomed &&
                            ` · showing ${took(shown[1] - shown[0])} of it`}
                    </span>
                    <span className="flex items-center gap-1 max-@xl:hidden">
                        <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Zoom in on the time axis"
                            onClick={() => zoom(0.5)}
                        >
                            <Plus />
                        </Button>
                        <Button
                            size="icon-sm"
                            variant="ghost"
                            aria-label="Zoom out of the time axis"
                            disabled={!zoomed}
                            onClick={() => zoom(2)}
                        >
                            <Minus />
                        </Button>
                        <Button
                            size="sm"
                            variant="ghost"
                            disabled={!zoomed}
                            onClick={() => setRange(undefined)}
                        >
                            Whole
                        </Button>
                    </span>
                </div>
                <Waterfall
                    aria-label="What happened, on one time axis"
                    items={items}
                    range={shown}
                    expanded={open}
                    onExpandedChange={setExpanded}
                    value={selected?.id ?? null}
                    onValueChange={(value) => {
                        const span =
                            value === null ? undefined : byId.get(value);

                        setChosen(
                            span === undefined
                                ? ""
                                : span.kind === "call" &&
                                    span.callId !== undefined
                                  ? span.callId
                                  : span.id
                        );
                    }}
                    format={(value: number) => took(value)}
                    getBarLabel={(item, { duration }) => {
                        const span = byId.get(item.value);

                        return span?.startedAt === undefined
                            ? "no time recorded"
                            : `starts at ${at(span.startedAt)}, takes ${duration}`;
                    }}
                    className="min-w-0 text-sm"
                >
                    <WaterfallHeaderRow
                        className={cn(
                            COLUMNS,
                            "border-b border-line pb-1 text-xs text-ink-3"
                        )}
                    >
                        <WaterfallColumnHeader className="text-left font-normal">
                            Span
                        </WaterfallColumnHeader>
                        <WaterfallColumnHeader className="text-right font-normal">
                            Took
                        </WaterfallColumnHeader>
                        <WaterfallColumnHeader
                            aria-label="Timeline"
                            className="relative hidden h-4 font-normal @xl:block"
                        >
                            <WaterfallAxis maxTicks={4}>
                                {({ ticks }) =>
                                    ticks.map((tick) => (
                                        <span
                                            key={tick.time}
                                            className="absolute top-0 left-(--at) border-l border-line pl-1 whitespace-nowrap"
                                            style={{
                                                // SAFETY: a custom property is a key of a style as any other.
                                                ["--at" as string]: `${tick.position}%`,
                                            }}
                                        >
                                            {tick.label}
                                        </span>
                                    ))
                                }
                            </WaterfallAxis>
                        </WaterfallColumnHeader>
                    </WaterfallHeaderRow>
                    {rows.map(({ item }) => {
                        const span = byId.get(item.value);

                        if (span === undefined) return null;

                        const tone = toneOf(span);
                        const word = wordOf(span);

                        return (
                            <WaterfallRow
                                key={span.id}
                                value={span.id}
                                data-step={span.callId ?? span.id}
                                data-kind={span.kind}
                                className={cn(
                                    COLUMNS,
                                    "group/span cursor-pointer rounded-sm border-b border-line py-1.5 outline-none last:border-0 hover:bg-hover focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-inset data-selected:bg-signal-soft"
                                )}
                            >
                                <WaterfallRowHeader className="flex min-w-0 items-baseline gap-1.5 pl-[calc((var(--waterfall-level)-1)*1rem)] text-left font-normal">
                                    <span className="flex w-4 shrink-0 justify-center self-center">
                                        {item.children !== undefined && (
                                            <WaterfallIndicator className="rounded-sm text-ink-3 hover:text-ink">
                                                <ChevronRight
                                                    aria-hidden="true"
                                                    className="size-3.5 transition-[rotate] group-data-expanded/span:rotate-90"
                                                />
                                            </WaterfallIndicator>
                                        )}
                                    </span>
                                    <span
                                        className={cn(
                                            "shrink-0",
                                            span.kind === "call"
                                                ? "font-mono text-[0.93em] font-medium"
                                                : span.kind === "request"
                                                  ? "font-medium"
                                                  : "text-ink-2"
                                        )}
                                    >
                                        {span.label}
                                    </span>
                                    {word !== undefined && (
                                        <State
                                            tone={tone}
                                            className="shrink-0 text-xs"
                                        >
                                            {word}
                                        </State>
                                    )}
                                    {span.text !== undefined &&
                                        span.kind !== "turn" && (
                                            <span
                                                className={cn(
                                                    "min-w-0 truncate text-xs text-ink-3",
                                                    span.kind !== "report" &&
                                                        "font-mono"
                                                )}
                                            >
                                                {span.text}
                                            </span>
                                        )}
                                </WaterfallRowHeader>
                                <WaterfallCell className="text-right text-xs whitespace-nowrap text-ink-2">
                                    {lengthOf(span)}
                                </WaterfallCell>
                                <WaterfallBar className="relative hidden h-5 @xl:block">
                                    {span.startedAt !== undefined && (
                                        <span
                                            aria-hidden="true"
                                            className={cn(
                                                "absolute left-(--waterfall-start) w-(--waterfall-size) min-w-[3px] rounded-[2px]",
                                                BARS[span.kind]?.(tone),
                                                span.endedAt === undefined &&
                                                    span.kind !== "wait" &&
                                                    "animate-pulse"
                                            )}
                                        />
                                    )}
                                </WaterfallBar>
                            </WaterfallRow>
                        );
                    })}
                </Waterfall>
                <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-ink-3 max-@xl:hidden">
                    <span className="flex items-center gap-1.5">
                        <span className="hatched inline-block h-2 w-5 rounded-[2px]" />
                        waited for a person
                    </span>
                    <span className="flex items-center gap-1.5">
                        <span className="inline-block h-2 w-5 rounded-[2px] bg-ink-2" />
                        a tool ran
                    </span>
                    <span className="flex items-center gap-1.5">
                        <span className="inline-block h-0.5 w-5 bg-line-strong" />
                        a model turn, about
                    </span>
                </p>
            </div>
            {selected !== undefined && (
                <Selected
                    span={selected}
                    step={stepOf(selected)}
                    facts={facts}
                />
            )}
        </div>
    );
};
