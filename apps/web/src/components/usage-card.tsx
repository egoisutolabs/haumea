// What the models cost since haumea started: the requests and tokens, and the tokens of each of the last 60
// minutes as one bar. The budget is LiteLLM's; this shows where the tokens go now.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { api, type Usage, type UsageCount } from "@/lib/api";
import { clock, compact, span } from "@/lib/format";
import { cn } from "@/lib/utils";

const MINUTE = 60_000;

const MINUTES = 60;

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

const Figure = ({ label, value }: { label: string; value: string }) => (
    <div>
        <div className="text-lg font-semibold tabular-nums">{value}</div>
        <div className="text-xs text-muted-foreground">{label}</div>
    </div>
);

export const UsageCard = () => {
    const [hovered, setHovered] = useState<number | undefined>();

    const { data } = useQuery({
        queryKey: ["usage"],
        queryFn: api.usage,
        refetchInterval: 5000,
    });

    if (data === undefined) return null;

    const now = Date.now();
    const bars = window(data, now);

    const top = Math.max(
        1,
        ...bars.map((bar) => (bar.count ? tokens(bar.count) : 0))
    );

    const shown = hovered === undefined ? undefined : bars[hovered];

    return (
        <Card>
            <CardContent className="space-y-4">
                <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">Model usage</span>
                    <span className="text-xs text-muted-foreground">
                        since start, {span(now - data.since)} ago
                    </span>
                </div>

                <div className="grid grid-cols-3 gap-3">
                    <Figure
                        label="requests"
                        value={compact(data.total.calls)}
                    />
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
                        className="flex h-14 items-end gap-0.5"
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
                                            "w-full rounded-t-[3px] transition-[height,opacity] duration-300",
                                            value === 0
                                                ? "bg-muted"
                                                : "bg-sky-500",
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
                    <div className="flex h-4 justify-between text-xs text-muted-foreground tabular-nums">
                        {shown === undefined ? (
                            <>
                                <span>60 min ago</span>
                                <span>tokens per minute</span>
                                <span>now</span>
                            </>
                        ) : (
                            <>
                                <span>{clock(shown.at)}</span>
                                <span className="text-foreground">
                                    {shown.count === undefined
                                        ? "no request"
                                        : `${compact(tokens(shown.count))} tokens · ${shown.count.calls} request${shown.count.calls === 1 ? "" : "s"}`}
                                </span>
                            </>
                        )}
                    </div>
                </div>

                <div className="space-y-1 border-t pt-3 text-xs text-muted-foreground">
                    {Object.entries(data.models).map(([name, count]) => (
                        <div key={name} className="flex justify-between">
                            <span>{name}</span>
                            <span className="tabular-nums">
                                {count.calls} request
                                {count.calls === 1 ? "" : "s"} ·{" "}
                                {compact(tokens(count))} tokens
                                {count.failed > 0 &&
                                    ` · ${count.failed} failed`}
                            </span>
                        </div>
                    ))}
                    {data.total.calls === 0 && (
                        <span>No model request since haumea started.</span>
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
            </CardContent>
        </Card>
    );
};
