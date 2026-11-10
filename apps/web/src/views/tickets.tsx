// Tickets: the open ones by who acts next, or the ended ones, with a search. A row opens the Ticket's panel.
import { useQuery } from "@tanstack/react-query";
import { Inbox, RefreshCw, Search } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { StateBadge, WaitBadge } from "@/components/status";
import { useTicketSheet } from "@/components/ticket-sheet";
import {
    Empty,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { api, type TicketRow } from "@/lib/api";
import { ago, elapsed, plain } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Which Tickets the list shows: every open one, the open ones by who acts next, or the ended ones. */
export type TicketFilter = "all" | "person" | "worker" | "event" | "ended";

const FILTERS: { value: TicketFilter; label: string }[] = [
    { value: "all", label: "Open" },
    { value: "person", label: "Need a person" },
    { value: "worker", label: "Agent works" },
    { value: "event", label: "Wait for an event" },
    { value: "ended", label: "Ended" },
];

let preset: TicketFilter = "all";

/** Set the filter the list starts with the next time it opens, such as from a tile of the Overview. */
export const presetFilter = (filter: TicketFilter): void => {
    preset = filter;
};

const matches = (row: TicketRow, words: string): boolean =>
    words === "" ||
    [row.title, row.actor, row.id, row.latest?.text ?? "", ...row.threads]
        .join(" ")
        .toLowerCase()
        .includes(words);

export const Tickets = ({ id }: { id: string | undefined }) => {
    const sheet = useTicketSheet();
    const [filter, setFilter] = useState<TicketFilter>(preset);
    const [search, setSearch] = useState("");
    const input = useRef<HTMLInputElement>(null);
    const state = filter === "ended" ? "ended" : "open";

    const { data } = useQuery({
        queryKey: ["tickets", state],
        queryFn: () => api.tickets(state),
        refetchInterval: 3000,
    });

    // `#tickets/<id>` opens that Ticket: a link to one Ticket can be kept or sent.
    useEffect(() => {
        if (id !== undefined) sheet.open(id);
    }, [id, sheet]);

    // "/" puts the cursor in the search field, as in most lists.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            const typing =
                event.target instanceof HTMLElement &&
                ["INPUT", "TEXTAREA"].includes(event.target.tagName);

            if (event.key !== "/" || typing) return;

            event.preventDefault();
            input.current?.focus();
        };

        addEventListener("keydown", onKey);

        return () => removeEventListener("keydown", onKey);
    }, []);

    const all =
        state === "ended" ? (data ?? []).slice().reverse() : (data ?? []);

    const words = search.trim().toLowerCase();

    const rows = all.filter(
        (row) =>
            (filter === "all" ||
                filter === "ended" ||
                row.waiting.on === filter) &&
            matches(row, words)
    );

    const count = (value: TicketFilter): number | undefined =>
        state === "ended" || value === "ended"
            ? undefined
            : all.filter((row) => value === "all" || row.waiting.on === value)
                  .length;

    return (
        <div className="mx-auto max-w-5xl space-y-4 p-4 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="text-2xl font-semibold tracking-tight">
                    Tickets
                </h1>
                <div className="relative w-full sm:w-72">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                        ref={input}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        onKeyDown={(event) =>
                            event.key === "Escape" && setSearch("")
                        }
                        placeholder="Search title, person, id"
                        className="pr-8 pl-8"
                    />
                    <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
                        /
                    </kbd>
                </div>
            </div>

            <div className="flex flex-wrap gap-1">
                {FILTERS.map((item) => (
                    <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                            preset = item.value;
                            setFilter(item.value);
                        }}
                        className={cn(
                            "relative rounded-full px-3 py-1.5 text-sm transition-colors",
                            filter === item.value
                                ? "text-foreground"
                                : "text-muted-foreground hover:text-foreground"
                        )}
                    >
                        {filter === item.value && (
                            <motion.span
                                layoutId="ticket-filter"
                                className="absolute inset-0 rounded-full bg-muted"
                                transition={{
                                    type: "spring",
                                    stiffness: 500,
                                    damping: 38,
                                }}
                            />
                        )}
                        <span className="relative">
                            {item.label}
                            {count(item.value) !== undefined && (
                                <span className="ml-1.5 text-xs text-muted-foreground tabular-nums">
                                    {count(item.value)}
                                </span>
                            )}
                        </span>
                    </button>
                ))}
            </div>

            {data === undefined &&
                [0, 1, 2].map((row) => (
                    <Skeleton key={row} className="h-20 w-full rounded-xl" />
                ))}

            {data !== undefined && rows.length === 0 && (
                <Empty className="border border-dashed">
                    <EmptyHeader>
                        <EmptyMedia variant="icon">
                            <Inbox />
                        </EmptyMedia>
                        <EmptyTitle>
                            {words !== ""
                                ? "No Ticket matches"
                                : state === "open"
                                  ? "No Tickets here"
                                  : "No ended Tickets"}
                        </EmptyTitle>
                        <EmptyDescription>
                            {words !== ""
                                ? `Nothing in this list has "${search.trim()}".`
                                : state === "open"
                                  ? "haumea has no work of this kind in progress."
                                  : "Nothing has finished yet."}
                        </EmptyDescription>
                    </EmptyHeader>
                </Empty>
            )}

            <div className="space-y-2">
                <AnimatePresence initial={false} mode="popLayout">
                    {rows.map((row, index) => (
                        <motion.button
                            key={row.id}
                            layout
                            type="button"
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, x: -12 }}
                            transition={{ delay: Math.min(index, 8) * 0.025 }}
                            whileHover={{ y: -2 }}
                            whileTap={{ scale: 0.995 }}
                            onClick={() => sheet.open(row.id)}
                            className="flex w-full items-start gap-4 rounded-xl border bg-card p-4 text-left shadow-xs transition-shadow hover:shadow-md"
                        >
                            <div className="min-w-0 flex-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-medium">
                                        {row.title}
                                    </span>
                                    {row.open ? (
                                        <WaitBadge on={row.waiting.on} />
                                    ) : (
                                        <StateBadge
                                            state={
                                                row.ended?.outcome ?? "ended"
                                            }
                                        >
                                            ended {row.ended?.outcome}
                                        </StateBadge>
                                    )}
                                    {row.uncertain > 0 && (
                                        <StateBadge state="failed">
                                            {row.uncertain} unknown outcome
                                        </StateBadge>
                                    )}
                                </div>
                                {row.open && (
                                    <p className="text-sm text-muted-foreground">
                                        {row.waiting.action}
                                    </p>
                                )}
                                {row.latest !== undefined && (
                                    <p className="line-clamp-2 text-sm text-muted-foreground">
                                        <StateBadge state={row.latest.state} />{" "}
                                        {plain(row.latest.text)}
                                    </p>
                                )}
                            </div>
                            <div className="shrink-0 space-y-1 text-right text-xs text-muted-foreground">
                                <div>{row.actor}</div>
                                <div>
                                    {row.ended === undefined
                                        ? ago(row.started)
                                        : `ended ${ago(row.ended.at)}`}
                                </div>
                                {row.activity?.tool !== undefined && (
                                    <div className="flex items-center justify-end gap-1 text-sky-600 dark:text-sky-400">
                                        <RefreshCw className="size-3 animate-spin" />
                                        {row.activity.tool.name}{" "}
                                        {elapsed(row.activity.tool.since)}
                                    </div>
                                )}
                            </div>
                        </motion.button>
                    ))}
                </AnimatePresence>
            </div>
        </div>
    );
};
