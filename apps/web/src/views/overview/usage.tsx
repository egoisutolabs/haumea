// Owns the model usage of the Overview: the token totals, the last sixty minutes and the hovered minute.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { type Usage, type UsageCount, api } from "@/lib/api";
import { clock, compact, span } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Hint } from "@/components/hint";
import { FirstRead } from "@/components/list-states";
import { Skeleton } from "@/components/ui/skeleton";
import { partWords } from "@/lib/words/health";

/** Holds the number of milliseconds in one minute. */
const MINUTE = 60_000;

/** Holds the number of minutes shown in the usage chart. */
const MINUTES = 60;

/** Adds the input and output tokens of a usage count. */
const tokens = (count: UsageCount) => count.inputTokens + count.outputTokens;

/** The last 60 minutes, oldest first, each with its count or none. */
const window = (usage: Usage, now: number) => {
    const end = now - (now % MINUTE);
    const known = new Map(usage.minutes.map((minute) => [minute.at, minute]));

    return Array.from({ length: MINUTES }, (_, index) => {
        const at = end - (MINUTES - 1 - index) * MINUTE;

        return { at, count: known.get(at) };
    });
};

/** Shows one labeled usage total. */
const Figure = ({ label, value }: { label: string; value: string }) => (
    <div>
        <div className="text-lg font-medium tabular-nums">{value}</div>
        <div className="text-xs text-ink-3">{label}</div>
    </div>
);

/** Shows model totals and the last sixty minutes of token usage. */
export const ModelUsage = () => {
    const [hovered, setHovered] = useState<number | undefined>();

    const usage = useQuery({
        queryKey: ["usage"],
        queryFn: api.usage,
        refetchInterval: 5000,
    });

    const { data } = usage;

    if (data === undefined)
        return (
            <FirstRead what="the model usage" query={usage}>
                <Skeleton className="h-32 w-full" />
            </FirstRead>
        );

    const now = Date.now();
    const bars = window(data, now);

    const top = Math.max(
        1,
        ...bars.map((bar) => (bar.count ? tokens(bar.count) : 0))
    );

    const shown = hovered === undefined ? undefined : bars[hovered];

    return (
        <div className="space-y-4 pt-2">
            <p className="text-xs text-ink-3">
                Since haumea started, {span(now - data.since)} ago. A restart
                sets it to zero.
            </p>

            <div className="grid grid-cols-3 gap-3">
                <Figure label="requests" value={compact(data.total.calls)} />
                <Figure
                    label="tokens in"
                    value={compact(data.total.inputTokens)}
                />
                <Figure
                    label="tokens out"
                    value={compact(data.total.outputTokens)}
                />
            </div>

            <div className="space-y-1.5">
                <div
                    className="flex h-12 items-end gap-0.5"
                    onMouseLeave={() => setHovered(undefined)}
                    role="img"
                    aria-label="Tokens per minute, the last 60 minutes"
                >
                    {bars.map((bar, index) => {
                        const value = bar.count ? tokens(bar.count) : 0;

                        return (
                            <div
                                key={bar.at}
                                className="flex h-full flex-1 items-end"
                                onMouseEnter={() => setHovered(index)}
                            >
                                <div
                                    className={cn(
                                        "w-full rounded-t-[2px] transition-[height,opacity] duration-(--slow)",
                                        value === 0 ? "bg-line" : "bg-ink-2",
                                        hovered !== undefined &&
                                            hovered !== index &&
                                            "opacity-50"
                                    )}
                                    style={{
                                        height:
                                            value === 0
                                                ? "2px"
                                                : `${Math.max(8, (value / top) * 100)}%`,
                                    }}
                                />
                            </div>
                        );
                    })}
                </div>
                <div className="flex h-4 justify-between text-xs text-ink-3 tabular-nums">
                    {shown === undefined ? (
                        <>
                            <span>60 min ago</span>
                            <span>tokens per minute</span>
                            <span>now</span>
                        </>
                    ) : (
                        <>
                            <span>{clock(shown.at)}</span>
                            <span className="text-ink">
                                {shown.count === undefined
                                    ? "no request"
                                    : `${compact(tokens(shown.count))} tokens · ${shown.count.calls} request${shown.count.calls === 1 ? "" : "s"}`}
                            </span>
                        </>
                    )}
                </div>
            </div>

            <div className="space-y-1 text-sm text-ink-2">
                {Object.entries(data.models).map(([name, count]) => (
                    <div key={name} className="flex justify-between">
                        <Hint text={`Model role: ${name}`}>
                            {partWords(`model: ${name}`).label}
                        </Hint>
                        <span className="tabular-nums">
                            {count.calls} request
                            {count.calls === 1 ? "" : "s"} ·{" "}
                            {compact(tokens(count))} tokens
                            {count.failed > 0 && ` · ${count.failed} failed`}
                        </span>
                    </div>
                ))}
                {data.total.calls === 0 && (
                    <span>
                        No model request since haumea started. The requests and
                        tokens of each model show here.
                    </span>
                )}
                {data.total.cachedTokens > 0 && (
                    <div className="flex justify-between">
                        <span>read from the cache</span>
                        <span className="tabular-nums">
                            {compact(data.total.cachedTokens)} of{" "}
                            {compact(data.total.inputTokens)} tokens in
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
};
