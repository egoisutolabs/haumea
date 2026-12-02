// Owns the navigation between the five destinations: a rail with names on a wide screen, a rail of icons on a
// middle one, and a bar at the bottom of a phone.
import {
    Inbox,
    ListTodo,
    MessageSquare,
    Scale,
    SlidersHorizontal,
} from "lucide-react";
import type { ReactNode } from "react";
import { PolicyDraftDot } from "@/components/draft-dot";
import { Mark } from "@/components/shell/brand";
import { type Shell } from "@/components/shell/use-shell";
import { ThemeSwitch } from "@/components/shell/theme-switch";
import { Kbd } from "@/components/ui/kbd";
import { DESTINATIONS } from "@/lib/destinations";
import { type View, href } from "@/lib/route";
import { cn } from "@/lib/utils";

const ICONS: Record<View, ReactNode> = {
    overview: <Inbox />,
    work: <ListTodo />,
    ask: <MessageSquare />,
    policy: <Scale />,
    settings: <SlidersHorizontal />,
};

/** The count beside a destination: what needs a person on the Overview, the open work on Work. */
const Count = ({ view, shell }: { view: View; shell: Shell }) => {
    const count =
        view === "overview"
            ? (shell.needs ?? 0)
            : view === "work"
              ? shell.open
              : 0;

    if (count === 0) return null;

    return (
        <span
            key={count}
            aria-label={
                view === "overview"
                    ? `${count} need${count === 1 ? "s" : ""} a decision`
                    : `${count} open`
            }
            className={cn(
                "flex h-4 min-w-4 animate-arrive items-center justify-center rounded-full px-1 text-[11px] font-medium tabular-nums max-lg:absolute max-lg:top-0.5 max-lg:right-0.5 lg:ml-auto",
                view === "overview"
                    ? "bg-signal text-signal-ink"
                    : "text-ink-3 max-lg:hidden"
            )}
        >
            {count}
        </span>
    );
};

/** The links to the five destinations, with the digit that goes to each. */
export const Navigation = ({ view, shell }: { view: View; shell: Shell }) => (
    <nav
        aria-label="Destinations"
        className="flex shrink-0 border-line bg-canvas max-sm:order-last max-sm:border-t max-sm:pb-[env(safe-area-inset-bottom)] sm:w-14 sm:flex-col sm:border-r sm:p-2 lg:w-52 lg:p-3"
    >
        <a
            href={href("overview")}
            aria-label="haumea, to the Overview"
            className="mb-4 flex h-9 items-center gap-2 rounded-md px-1.5 text-ink max-sm:hidden max-lg:justify-center"
        >
            <Mark />
            <span className="text-lg font-semibold tracking-tight max-lg:hidden">
                haumea
            </span>
        </a>

        <ul className="flex flex-1 gap-0.5 max-sm:justify-around sm:flex-col">
            {DESTINATIONS.map((destination, index) => {
                const current = destination.view === view;

                return (
                    <li key={destination.view} className="max-sm:flex-1">
                        <a
                            href={href(destination.view)}
                            aria-current={current ? "page" : undefined}
                            title={destination.does}
                            className={cn(
                                "group relative flex items-center gap-2.5 rounded-md text-base transition-colors max-sm:h-14 max-sm:flex-col max-sm:justify-center max-sm:gap-0.5 max-sm:text-[11px] sm:h-8 sm:px-2 max-lg:sm:justify-center [&_svg]:size-4 [&_svg]:shrink-0",
                                current
                                    ? "font-medium text-ink sm:bg-hover"
                                    : "text-ink-2 hover:bg-hover hover:text-ink"
                            )}
                        >
                            {ICONS[destination.view]}
                            <span className="sm:max-lg:sr-only">
                                {destination.label}
                            </span>
                            <Count view={destination.view} shell={shell} />
                            {destination.view === "policy" && (
                                <PolicyDraftDot />
                            )}
                            <Kbd className="ml-auto opacity-0 transition-opacity group-hover:opacity-100 max-lg:hidden [.flex+&]:ml-1.5">
                                {index + 1}
                            </Kbd>
                        </a>
                    </li>
                );
            })}
        </ul>

        <div className="flex items-center max-sm:hidden max-lg:justify-center">
            <ThemeSwitch />
        </div>
    </nav>
);
