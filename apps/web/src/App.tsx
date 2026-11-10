// The shell of the dashboard: the navigation, the health of haumea at a glance, and the current view.
import { useQuery } from "@tanstack/react-query";
import {
    Activity,
    Layers,
    ListChecks,
    MessagesSquare,
    Monitor,
    Moon,
    Search,
    SlidersHorizontal,
    Sun,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState, type ReactNode } from "react";
import { CommandPalette } from "@/components/command-palette";
import { LiveDot } from "@/components/status";
import { TicketSheetProvider } from "@/components/ticket-sheet";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { api } from "@/lib/api";
import { go, useRoute, type View } from "@/lib/route";
import { nextTheme, setTheme, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { Ask } from "@/views/ask";
import { Overview } from "@/views/overview";
import { Queues } from "@/views/queues";
import { SettingsView } from "@/views/settings";
import { Tickets } from "@/views/tickets";

const NAV: { view: View; label: string; icon: ReactNode }[] = [
    { view: "ask", label: "Ask", icon: <MessagesSquare /> },
    { view: "overview", label: "Overview", icon: <Activity /> },
    { view: "tickets", label: "Tickets", icon: <ListChecks /> },
    { view: "queues", label: "Queues", icon: <Layers /> },
    { view: "settings", label: "Settings", icon: <SlidersHorizontal /> },
];

const THEME_ICONS = { system: <Monitor />, light: <Sun />, dark: <Moon /> };

/** Whether a key press is typed into a field, so it is not a shortcut. */
const typing = (event: KeyboardEvent): boolean =>
    event.target instanceof HTMLElement &&
    (["INPUT", "TEXTAREA"].includes(event.target.tagName) ||
        event.target.isContentEditable);

export const App = () => {
    const { view, id } = useRoute();
    const theme = useTheme();
    const [palette, setPalette] = useState(false);

    // Cmd or Ctrl and K opens the palette; a digit, outside a field, goes to the view of that number.
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "k" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                setPalette((open) => !open);

                return;
            }

            if (typing(event) || event.metaKey || event.ctrlKey || event.altKey)
                return;

            const target = NAV[Number(event.key) - 1];

            if (target !== undefined) go(target.view);
        };

        addEventListener("keydown", onKey);

        return () => removeEventListener("keydown", onKey);
    }, []);

    const overview = useQuery({
        queryKey: ["overview"],
        queryFn: api.overview,
        refetchInterval: 3000,
    });

    const data = overview.data;

    const failed = Object.values(data?.health ?? {}).some(
        (entry) => entry.state !== "ok"
    );

    const needs = (data?.counts.person ?? 0) + (data?.approvals.length ?? 0);

    const queued = Object.values(data?.effects ?? {}).reduce(
        (sum, queue) => sum + queue.failing + queue.parked,
        data?.stuckMessages.length ?? 0
    );

    const badges: Partial<Record<View, { count: number; tone: string }>> = {
        overview: { count: needs, tone: "bg-amber-500 text-white" },
        tickets: {
            count: data?.counts.open ?? 0,
            tone: "bg-muted text-muted-foreground",
        },
        queues: { count: queued, tone: "bg-red-500 text-white" },
    };

    const status = overview.isError
        ? { tone: "error" as const, text: "haumea does not answer" }
        : failed
          ? { tone: "error" as const, text: "A background loop failed" }
          : (data?.counts.worker ?? 0) > 0
            ? {
                  tone: "busy" as const,
                  text: `${data?.counts.worker} agent(s) working`,
              }
            : { tone: "ok" as const, text: "Healthy and idle" };

    return (
        <TooltipProvider>
            <TicketSheetProvider>
                <div className="flex h-dvh bg-background text-foreground">
                    <nav className="flex w-14 shrink-0 flex-col border-r bg-sidebar p-2 lg:w-56 lg:p-3">
                        <div className="flex items-center justify-center gap-2.5 py-3 lg:justify-start lg:px-2">
                            <motion.div
                                className="flex size-7 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground"
                                whileHover={{ rotate: -8, scale: 1.05 }}
                            >
                                h
                            </motion.div>
                            <span className="hidden font-semibold tracking-tight lg:inline">
                                haumea
                            </span>
                        </div>

                        <button
                            type="button"
                            onClick={() => setPalette(true)}
                            title="Search and go to (Cmd K)"
                            className="mt-1 flex items-center justify-center gap-2 rounded-lg border bg-background/60 px-2.5 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground lg:justify-start"
                        >
                            <Search className="size-4" />
                            <span className="hidden lg:inline">Go to…</span>
                            <kbd className="ml-auto hidden rounded border bg-muted px-1.5 font-mono text-[10px] lg:inline">
                                ⌘K
                            </kbd>
                        </button>

                        <div className="mt-2 space-y-0.5">
                            {NAV.map((item) => (
                                <button
                                    key={item.view}
                                    type="button"
                                    onClick={() => go(item.view)}
                                    title={item.label}
                                    className={cn(
                                        "relative flex w-full items-center justify-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors lg:justify-start [&_svg]:size-4",
                                        view === item.view
                                            ? "text-foreground"
                                            : "text-muted-foreground hover:text-foreground"
                                    )}
                                >
                                    {view === item.view && (
                                        <motion.span
                                            layoutId="nav-active"
                                            className="absolute inset-0 rounded-lg bg-sidebar-accent"
                                            transition={{
                                                type: "spring",
                                                stiffness: 500,
                                                damping: 38,
                                            }}
                                        />
                                    )}
                                    <span className="relative flex items-center gap-2.5">
                                        {item.icon}
                                        <span className="hidden lg:inline">
                                            {item.label}
                                        </span>
                                    </span>
                                    {(badges[item.view]?.count ?? 0) > 0 && (
                                        <motion.span
                                            key={badges[item.view]?.count}
                                            initial={{ scale: 0.6 }}
                                            animate={{ scale: 1 }}
                                            className={cn(
                                                "absolute top-0.5 right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold lg:relative lg:top-auto lg:right-auto lg:ml-auto lg:h-5 lg:min-w-5 lg:px-1.5 lg:text-[11px]",
                                                badges[item.view]?.tone
                                            )}
                                        >
                                            {badges[item.view]?.count}
                                        </motion.span>
                                    )}
                                </button>
                            ))}
                        </div>

                        <div className="mt-auto space-y-2">
                            <button
                                type="button"
                                onClick={() => setTheme(nextTheme(theme))}
                                title={`Theme: ${theme}`}
                                className="flex w-full items-center justify-center gap-2.5 rounded-lg px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground lg:justify-start [&_svg]:size-4"
                            >
                                <motion.span
                                    key={theme}
                                    initial={{ rotate: -60, opacity: 0 }}
                                    animate={{ rotate: 0, opacity: 1 }}
                                >
                                    {THEME_ICONS[theme]}
                                </motion.span>
                                <span className="hidden capitalize lg:inline">
                                    {theme} theme
                                </span>
                            </button>
                            <div
                                className="flex items-center justify-center gap-2.5 rounded-lg border bg-background/60 px-3 py-2.5 text-xs text-muted-foreground lg:justify-start"
                                title={status.text}
                            >
                                <LiveDot tone={status.tone} />
                                <span className="hidden truncate lg:inline">
                                    {status.text}
                                </span>
                            </div>
                        </div>
                    </nav>

                    <main className="min-w-0 flex-1 overflow-hidden">
                        <AnimatePresence mode="wait" initial={false}>
                            <motion.div
                                key={view}
                                initial={{ opacity: 0, y: 6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.16 }}
                                className={cn(
                                    "h-full",
                                    view !== "ask" && "overflow-y-auto"
                                )}
                            >
                                {view === "ask" && <Ask id={id} />}
                                {view === "overview" && <Overview />}
                                {view === "tickets" && <Tickets id={id} />}
                                {view === "queues" && <Queues />}
                                {view === "settings" && <SettingsView />}
                            </motion.div>
                        </AnimatePresence>
                    </main>
                </div>
                <CommandPalette
                    open={palette}
                    onOpenChange={setPalette}
                    views={NAV}
                />
                <Toaster position="bottom-right" />
            </TicketSheetProvider>
        </TooltipProvider>
    );
};
