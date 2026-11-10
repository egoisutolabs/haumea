// Overview: does anything need a person now, what does haumea do, what did it do, and is it healthy?
import { useQuery } from "@tanstack/react-query";
import {
    CircleCheck,
    MailWarning,
    RefreshCw,
    ShieldQuestion,
    TriangleAlert,
} from "lucide-react";
import {
    animate,
    AnimatePresence,
    motion,
    useMotionValue,
    useTransform,
} from "motion/react";
import { useEffect, type ReactNode } from "react";
import { ActivityFeed } from "@/components/activity-feed";
import { LiveDot } from "@/components/status";
import { useTicketSheet } from "@/components/ticket-sheet";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { UsageCard } from "@/components/usage-card";
import { ago, elapsed, span } from "@/lib/format";
import { go } from "@/lib/route";
import { presetFilter, type TicketFilter } from "@/views/tickets";
import { cn } from "@/lib/utils";

/** A number that counts to its new value. */
const Count = ({ value }: { value: number }) => {
    const motionValue = useMotionValue(value);
    const shown = useTransform(motionValue, (current) => Math.round(current));

    useEffect(() => {
        const controls = animate(motionValue, value, {
            duration: 0.5,
            ease: "easeOut",
        });

        return () => controls.stop();
    }, [motionValue, value]);

    return <motion.span>{shown}</motion.span>;
};

const Attention = ({
    icon,
    tone,
    title,
    detail,
    onClick,
}: {
    icon: ReactNode;
    tone: string;
    title: string;
    detail: string;
    onClick?: () => void;
}) => (
    <motion.button
        layout
        type="button"
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.97 }}
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.99 }}
        onClick={onClick}
        className="flex w-full items-start gap-3 rounded-xl border bg-card p-4 text-left shadow-xs transition-shadow hover:shadow-md"
    >
        <span
            className={cn(
                "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg [&_svg]:size-4",
                tone
            )}
        >
            {icon}
        </span>
        <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium">{title}</span>
            <span className="block truncate text-sm text-muted-foreground">
                {detail}
            </span>
        </span>
    </motion.button>
);

export const Overview = () => {
    const sheet = useTicketSheet();

    const { data } = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: 3000,
    });

    const open = useQuery({
        queryKey: ["tickets", "open"],
        queryFn: () => api.tickets("open"),
        refetchInterval: 3000,
    });

    if (data === undefined)
        return (
            <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-8">
                <Skeleton className="h-24 w-full rounded-xl" />
                <Skeleton className="h-28 w-full rounded-xl" />
            </div>
        );

    const loops = Object.entries(data.health);
    const failed = loops.filter(([, entry]) => entry.state !== "ok");

    const quiet =
        failed.length +
            data.approvals.length +
            data.needsPerson.length +
            data.uncertain.length +
            data.stuckMessages.length ===
        0;

    const started = Math.min(...loops.map(([, entry]) => entry.since));

    const working = (open.data ?? []).filter(
        (row) => row.waiting.on === "worker"
    );

    const stats: [string, number, string, TicketFilter][] = [
        ["Open Tickets", data.counts.open, "", "all"],
        [
            "Need a person",
            data.counts.person,
            data.counts.person > 0 ? "text-amber-500" : "",
            "person",
        ],
        [
            "Agent works",
            data.counts.worker,
            data.counts.worker > 0 ? "text-sky-500" : "",
            "worker",
        ],
        ["Wait for an event", data.counts.event, "", "event"],
        ["Ended", data.counts.ended, "", "ended"],
    ];

    return (
        <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-8">
            <header className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight">
                        Overview
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        {failed.length > 0
                            ? "A background loop failed."
                            : data.counts.worker > 0
                              ? `${data.counts.worker} agent${data.counts.worker === 1 ? " works" : "s work"} now.`
                              : "haumea is idle."}{" "}
                        {loops.length > 0 &&
                            `Its loops run for ${span(data.now - started)}.`}
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <button
                        type="button"
                        onClick={() => go("settings")}
                        className="rounded-full border px-2.5 py-1 transition-colors hover:bg-muted"
                    >
                        accept mode{" "}
                        <span className="font-medium text-foreground">
                            {data.policy.mode}
                        </span>
                    </button>
                    <span className="rounded-full border px-2.5 py-1 font-mono">
                        {data.policy.version}
                    </span>
                </div>
            </header>

            <section className="space-y-2">
                <AnimatePresence mode="popLayout">
                    {quiet && (
                        <motion.div
                            key="quiet"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="flex items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground"
                        >
                            <CircleCheck className="size-4 text-emerald-500" />
                            Nothing needs a person now.
                        </motion.div>
                    )}
                    {failed.map(([name, entry]) => (
                        <Attention
                            key={`health-${name}`}
                            icon={<TriangleAlert />}
                            tone="bg-red-500/15 text-red-500"
                            title={`The ${name} loop failed ${ago(entry.since)}`}
                            detail={entry.detail}
                        />
                    ))}
                    {data.approvals.map((request) => (
                        <Attention
                            key={request.id}
                            icon={<ShieldQuestion />}
                            tone="bg-amber-500/15 text-amber-500"
                            title={`Approval wanted: ${request.tool}`}
                            detail={request.summary}
                            onClick={() => sheet.open(request.ticketId)}
                        />
                    ))}
                    {data.needsPerson.map((row) => (
                        <Attention
                            key={row.id}
                            icon={<ShieldQuestion />}
                            tone="bg-amber-500/15 text-amber-500"
                            title={row.title}
                            detail={row.waiting.action}
                            onClick={() => sheet.open(row.id)}
                        />
                    ))}
                    {data.uncertain.map((row) => (
                        <Attention
                            key={`uncertain-${row.id}`}
                            icon={<TriangleAlert />}
                            tone="bg-red-500/15 text-red-500"
                            title={`${row.uncertain} tool call(s) with an unknown outcome`}
                            detail={row.title}
                            onClick={() => sheet.open(row.id)}
                        />
                    ))}
                    {data.stuckMessages.length > 0 && (
                        <Attention
                            key="stuck"
                            icon={<MailWarning />}
                            tone="bg-amber-500/15 text-amber-500"
                            title={`${data.stuckMessages.length} message(s) did not go out`}
                            detail="Open Queues to see why"
                            onClick={() => go("queues")}
                        />
                    )}
                </AnimatePresence>
            </section>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {stats.map(([label, value, tone, filter], index) => (
                    <motion.button
                        key={label}
                        type="button"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: 0.04 * index }}
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => {
                            presetFilter(filter);
                            go("tickets");
                        }}
                        className="rounded-xl border bg-card p-4 text-left shadow-xs transition-shadow hover:shadow-md"
                    >
                        <div
                            className={cn(
                                "text-3xl font-semibold tabular-nums",
                                tone
                            )}
                        >
                            <Count value={value} />
                        </div>
                        <div className="text-xs text-muted-foreground">
                            {label}
                        </div>
                    </motion.button>
                ))}
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
                <div className="space-y-6">
                    {working.length > 0 && (
                        <section className="space-y-3">
                            <h2 className="text-sm font-medium">Working now</h2>
                            <div className="space-y-2">
                                {working.map((row) => (
                                    <motion.button
                                        key={row.id}
                                        layout
                                        type="button"
                                        whileHover={{ y: -1 }}
                                        onClick={() => sheet.open(row.id)}
                                        className="flex w-full items-center gap-3 rounded-xl border bg-card px-4 py-3 text-left"
                                    >
                                        <LiveDot tone="busy" />
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium">
                                                {row.title}
                                            </span>
                                            <span className="block truncate text-xs text-muted-foreground">
                                                {row.waiting.action}
                                            </span>
                                        </span>
                                        {row.activity?.tool !== undefined && (
                                            <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-muted-foreground">
                                                <RefreshCw className="size-3 animate-spin" />
                                                {row.activity.tool.name}{" "}
                                                {elapsed(
                                                    row.activity.tool.since
                                                )}
                                            </span>
                                        )}
                                    </motion.button>
                                ))}
                            </div>
                        </section>
                    )}

                    <ActivityFeed />
                </div>

                <aside className="space-y-4">
                    <UsageCard />

                    <Card>
                        <CardContent className="space-y-3">
                            <span className="text-sm font-medium">
                                Background loops
                            </span>
                            {loops.map(([name, entry]) => (
                                <div
                                    key={name}
                                    className="flex items-center gap-2.5 text-sm"
                                    title={entry.detail}
                                >
                                    <LiveDot
                                        tone={
                                            entry.state === "ok"
                                                ? "ok"
                                                : "error"
                                        }
                                    />
                                    <span>{name}</span>
                                    <span className="ml-auto text-xs text-muted-foreground">
                                        {entry.state === "ok"
                                            ? `runs for ${span(data.now - entry.since)}`
                                            : `${entry.state === "degraded" ? "degraded" : "failed"} ${ago(entry.since)}`}
                                    </span>
                                </div>
                            ))}
                        </CardContent>
                    </Card>

                    <Card
                        className="cursor-pointer transition-shadow hover:shadow-md"
                        onClick={() => go("queues")}
                    >
                        <CardContent className="space-y-2">
                            <span className="text-sm font-medium">
                                Work that waits to run
                            </span>
                            {Object.keys(data.effects).length === 0 && (
                                <p className="text-xs text-muted-foreground">
                                    The queue is empty.
                                </p>
                            )}
                            {Object.entries(data.effects).map(
                                ([kind, queue]) => (
                                    <div
                                        key={kind}
                                        className="flex justify-between text-sm"
                                    >
                                        <span>{kind}</span>
                                        <span className="text-xs text-muted-foreground">
                                            {queue.waiting} wait
                                            {queue.failing > 0 &&
                                                ` · ${queue.failing} retry`}
                                            {queue.parked > 0 &&
                                                ` · ${queue.parked} parked`}
                                        </span>
                                    </div>
                                )
                            )}
                        </CardContent>
                    </Card>
                </aside>
            </div>
        </div>
    );
};
