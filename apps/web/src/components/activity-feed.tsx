// What haumea did lately, newest first: each message it judged, each Report, each Ticket that ended. An entry with a
// Ticket opens the Ticket's panel.
import { useQuery } from "@tanstack/react-query";
import { CircleStop, FileText, History, Scale } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { StateBadge } from "@/components/status";
import { useTicketSheet } from "@/components/ticket-sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type ActivityEntry } from "@/lib/api";
import { ago, plain } from "@/lib/format";
import { cn } from "@/lib/utils";

type Filter = "all" | ActivityEntry["kind"];

const FILTERS: { value: Filter; label: string }[] = [
    { value: "all", label: "All" },
    { value: "decision", label: "Decisions" },
    { value: "report", label: "Reports" },
    { value: "ended", label: "Ended" },
];

const ICONS: Record<ActivityEntry["kind"], ReactNode> = {
    decision: <Scale />,
    report: <FileText />,
    ended: <CircleStop />,
};

const WORDS: Record<ActivityEntry["kind"], string> = {
    decision: "decided",
    report: "reported",
    ended: "ended",
};

const Entry = ({ entry }: { entry: ActivityEntry }) => {
    const sheet = useTicketSheet();
    const ticketId = entry.ticketId;

    return (
        <motion.li
            layout
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            className="relative pl-9"
        >
            <span className="absolute top-2.5 left-0 flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground [&_svg]:size-3">
                {ICONS[entry.kind]}
            </span>
            <button
                type="button"
                disabled={ticketId === undefined}
                onClick={() => ticketId !== undefined && sheet.open(ticketId)}
                className={cn(
                    "w-full rounded-lg px-3 py-2 text-left transition-colors",
                    ticketId !== undefined && "hover:bg-muted/60"
                )}
            >
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <StateBadge state={entry.state}>
                        {WORDS[entry.kind]} {entry.state}
                    </StateBadge>
                    {entry.actor !== undefined && (
                        <span>
                            {entry.actor} · {entry.source}
                        </span>
                    )}
                    <span className="ml-auto tabular-nums">
                        {ago(entry.at)}
                    </span>
                </span>
                <span className="mt-1 line-clamp-2 block text-sm font-medium">
                    {plain(entry.title)}
                </span>
                <span className="line-clamp-2 block text-sm text-muted-foreground">
                    {plain(entry.text)}
                </span>
            </button>
        </motion.li>
    );
};

export const ActivityFeed = () => {
    const [filter, setFilter] = useState<Filter>("all");

    const { data } = useQuery({
        queryKey: ["activity"],
        queryFn: api.activity,
        refetchInterval: 4000,
    });

    const entries = (data ?? []).filter(
        (entry) => filter === "all" || entry.kind === filter
    );

    return (
        <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-medium">What haumea did</h2>
                <div className="flex gap-1">
                    {FILTERS.map((item) => (
                        <button
                            key={item.value}
                            type="button"
                            onClick={() => setFilter(item.value)}
                            className={cn(
                                "relative rounded-full px-2.5 py-1 text-xs transition-colors",
                                filter === item.value
                                    ? "text-foreground"
                                    : "text-muted-foreground hover:text-foreground"
                            )}
                        >
                            {filter === item.value && (
                                <motion.span
                                    layoutId="activity-filter"
                                    className="absolute inset-0 rounded-full bg-muted"
                                    transition={{
                                        type: "spring",
                                        stiffness: 500,
                                        damping: 38,
                                    }}
                                />
                            )}
                            <span className="relative">{item.label}</span>
                        </button>
                    ))}
                </div>
            </div>

            {data === undefined && (
                <div className="space-y-2">
                    {[0, 1, 2, 3].map((row) => (
                        <Skeleton key={row} className="h-16 w-full" />
                    ))}
                </div>
            )}

            {data !== undefined && entries.length === 0 && (
                <div className="flex items-center gap-3 rounded-xl border border-dashed p-5 text-sm text-muted-foreground">
                    <History className="size-5" />
                    {filter === "all"
                        ? "Nothing yet. A message to haumea, or an event it accepts, shows here."
                        : "Nothing of this kind yet."}
                </div>
            )}

            {entries.length > 0 && (
                <ol className="relative space-y-1 before:absolute before:top-3 before:bottom-3 before:left-3 before:w-px before:bg-border">
                    <AnimatePresence initial={false}>
                        {entries.map((entry) => (
                            <Entry key={entry.id} entry={entry} />
                        ))}
                    </AnimatePresence>
                </ol>
            )}
        </section>
    );
};
