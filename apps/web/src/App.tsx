// Owns the dashboard's shell: the navigation, the status line, the keyboard shortcuts, the palette, and the view
// of the address. A failure of a view, or an address that leads nowhere, stays inside the shell.
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useRef, useState } from "react";
import { CommandPalette } from "@/components/command-palette";
import {
    NotFound,
    ShellBoundary,
    ViewBoundary,
} from "@/components/shell/error-boundary";
import { Navigation } from "@/components/shell/navigation";
import { ATTENTION, StatusLine } from "@/components/shell/status-line";
import { useShell } from "@/components/shell/use-shell";
import {
    type Shortcut,
    registered,
    ShortcutsDialog,
} from "@/components/shortcuts";
import { Toaster } from "@/components/ui/toast";
import { DESTINATIONS } from "@/lib/destinations";
import { type Route, go, goToPart, useRoute } from "@/lib/route";
import { useDocumentTitle } from "@/lib/title";
import { Ask } from "@/views/ask";
import { Overview } from "@/views/overview";
import { Policy } from "@/views/policy";
import { SettingsView } from "@/views/settings";
import { Work } from "@/views/work";

/** The keys that work on every page: the palette, the digit of each destination, and the list of the keys. */
const useGlobalShortcuts = (
    togglePalette: () => void,
    showHelp: () => void
) => {
    useShortcut("mod+k", togglePalette, {
        description: "Search and go to a place, a Ticket or a conversation",
        allowInInput: true,
    });
    useShortcut("?", showHelp, { description: "Show this list" });

    const [first, second, third, fourth, fifth] = DESTINATIONS;

    useShortcut("1", () => first && go(first.view), {
        description: `Go to ${first?.label ?? ""}`,
    });
    useShortcut("2", () => second && go(second.view), {
        description: `Go to ${second?.label ?? ""}`,
    });
    useShortcut("3", () => third && go(third.view), {
        description: `Go to ${third?.label ?? ""}`,
    });
    useShortcut("4", () => fourth && go(fourth.view), {
        description: `Go to ${fourth?.label ?? ""}`,
    });
    useShortcut("5", () => fifth && go(fifth.view), {
        description: `Go to ${fifth?.label ?? ""}`,
    });
};

/** The view of an address. Each view reads its own part of the route. */
const View = ({ route }: { route: Route }) => {
    if (route.invalid) return <NotFound />;

    if (route.view === "overview") return <Overview route={route} />;

    if (route.view === "work") return <Work route={route} />;

    if (route.view === "ask") return <Ask id={route.path[0]} />;

    if (route.view === "policy") return <Policy route={route} />;

    return <SettingsView route={route} />;
};

/** The dashboard. A failure of its frame leaves a plain page with the destinations, never a blank window. */
export const App = () => (
    <ShellBoundary>
        <Shelled />
    </ShellBoundary>
);

/** Renders the navigation, the status line, the view of the address, and what stands over them. */
const Shelled = () => {
    const route = useRoute();
    const shell = useShell();

    useDocumentTitle(route, shell.needs);

    const [palette, setPalette] = useState(false);
    const [help, setHelp] = useState<Shortcut[] | undefined>();
    // The shortcuts of the page as they were before the palette opened: while it is open they are paused, and
    // the list that the palette's own command shows must still hold them.
    const known = useRef<Shortcut[]>([]);

    const openPalette = (open: boolean) => {
        if (open) known.current = registered();

        setPalette(open);
    };

    const showHelp = () => {
        const now = registered();

        setHelp(now.length > 0 ? now : known.current);
    };

    useGlobalShortcuts(() => openPalette(!palette), showHelp);

    return (
        <>
            <div className="flex h-dvh bg-canvas text-ink max-sm:flex-col">
                <Navigation view={route.view} shell={shell} />
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                    <StatusLine
                        shell={shell}
                        onSearch={() => openPalette(true)}
                        onAttention={() => goToPart("overview", ATTENTION)}
                    />
                    <main
                        key={route.view}
                        className="min-h-0 flex-1 animate-arrive overflow-y-auto"
                    >
                        <ViewBoundary at={location.hash}>
                            <View route={route} />
                        </ViewBoundary>
                    </main>
                </div>
            </div>
            <CommandPalette
                open={palette}
                onOpenChange={openPalette}
                showShortcuts={showHelp}
            />
            <ShortcutsDialog rows={help} onClose={() => setHelp(undefined)} />
            <Toaster />
        </>
    );
};
