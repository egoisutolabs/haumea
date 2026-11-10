// The small signs of state that every view shares: who acts next, the state of a Report, a live dot.
import { Bot, CircleDashed, Clock3, UserRound } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import type { WaitsOn } from "@/lib/api";
import { cn } from "@/lib/utils";

const WAITS: Record<WaitsOn, { label: string; icon: ReactNode; tone: string }> =
    {
        person: {
            label: "Needs a person",
            icon: <UserRound />,
            tone: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
        },
        worker: {
            label: "Agent works",
            icon: <Bot />,
            tone: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
        },
        event: {
            label: "Waits for an event",
            icon: <Clock3 />,
            tone: "bg-muted text-muted-foreground",
        },
        none: {
            label: "Ended",
            icon: <CircleDashed />,
            tone: "bg-muted text-muted-foreground",
        },
    };

/** Who acts next on a Ticket. */
export const WaitBadge = ({ on }: { on: WaitsOn }) => (
    <Badge
        variant="ghost"
        className={cn("gap-1 [&_svg]:size-3", WAITS[on].tone)}
    >
        {WAITS[on].icon}
        {WAITS[on].label}
    </Badge>
);

const TONES = new Map([
    ["ready", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
    ["completed", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
    ["accept", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
    ["attach", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
    ["approve", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
    ["delivered", "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"],
    ["progress", "bg-sky-500/15 text-sky-600 dark:text-sky-400"],
    ["running", "bg-sky-500/15 text-sky-600 dark:text-sky-400"],
    ["waiting", "bg-muted text-muted-foreground"],
    ["blocked", "bg-amber-500/15 text-amber-600 dark:text-amber-400"],
    ["pending", "bg-amber-500/15 text-amber-600 dark:text-amber-400"],
    ["parked", "bg-amber-500/15 text-amber-600 dark:text-amber-400"],
    ["failed", "bg-red-500/15 text-red-600 dark:text-red-400"],
    ["unavailable", "bg-red-500/15 text-red-600 dark:text-red-400"],
    ["abandoned", "bg-red-500/15 text-red-600 dark:text-red-400"],
    ["stopped", "bg-red-500/15 text-red-600 dark:text-red-400"],
    ["deny", "bg-red-500/15 text-red-600 dark:text-red-400"],
]);

/** A state word as a badge: a Report's state, a Decision's kind, a message's state. */
export const StateBadge = ({
    state,
    children,
}: {
    state: string;
    children?: ReactNode;
}) => (
    <Badge
        variant="ghost"
        className={cn(TONES.get(state) ?? "bg-muted text-muted-foreground")}
    >
        {children ?? state}
    </Badge>
);

/** A dot that breathes while the thing it stands for is alive. */
export const LiveDot = ({
    tone = "ok",
    className,
}: {
    tone?: "ok" | "error" | "busy" | "idle";
    className?: string;
}) => {
    const color = {
        ok: "bg-emerald-500",
        error: "bg-red-500",
        busy: "bg-sky-500",
        idle: "bg-muted-foreground/40",
    }[tone];

    return (
        <span className={cn("relative inline-flex size-2", className)}>
            {tone !== "idle" && (
                <span
                    className={cn(
                        "absolute inline-flex size-full animate-ping rounded-full opacity-60",
                        color
                    )}
                />
            )}
            <span
                className={cn(
                    "relative inline-flex size-2 rounded-full",
                    color
                )}
            />
        </span>
    );
};
