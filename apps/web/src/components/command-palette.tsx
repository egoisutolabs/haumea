// Owns the command palette: every destination and section of the dashboard, the main actions, each Ticket and
// each conversation, in one search. It is ui-sdk's Command inside a Dialog.
import { useQuery } from "@tanstack/react-query";
import {
    ArrowRight,
    CornerDownRight,
    Keyboard,
    ListTodo,
    MessageSquare,
    MessageSquarePlus,
    Play,
    SunMoon,
} from "lucide-react";
import { InspectEntries } from "@/components/palette/inspect";
import { PaletteText } from "@/components/palette/text";
import { State } from "@/components/state";
import { THEME_WORDS } from "@/components/shell/theme-switch";
import {
    Command,
    CommandAside,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { toast } from "@/components/ui/toast";
import { ticketState } from "@/components/work-row";
import { api } from "@/lib/api";
import { DESTINATIONS } from "@/lib/destinations";
import { ago } from "@/lib/format";
import { go } from "@/lib/route";
import { nextTheme, setTheme, useTheme } from "@/lib/theme";

/** How many ended Tickets the palette holds: the newest ones. Work searches all of them. */
const ENDED_LISTED = 40;

/** Loads Tickets and conversations while the palette is open. */
const usePaletteEntries = (open: boolean) => {
    const tickets = useQuery({
        queryKey: ["tickets", "open"],
        queryFn: () => api.tickets("open"),
        enabled: open,
    });

    const ended = useQuery({
        queryKey: ["tickets", "ended"],
        queryFn: () => api.tickets("ended"),
        enabled: open,
    });

    const conversations = useQuery({
        queryKey: ["conversations"],
        queryFn: api.conversations,
        enabled: open,
    });

    return {
        rows: [
            ...(tickets.data ?? []),
            ...(ended.data ?? []).slice().reverse().slice(0, ENDED_LISTED),
        ],
        conversations: conversations.data ?? [],
    };
};

/** Retries the paused work and says in a notice what came of it. */
const retryPaused = async (): Promise<void> => {
    const done = await api.unpark();

    if (done.done) toast.success("The paused work runs again");
    else toast.error(done.why ?? done.error ?? "Nothing is paused");
};

/** Searches the destinations, their sections, the actions, the Tickets and the conversations. */
export const CommandPalette = ({
    open,
    onOpenChange,
    showShortcuts,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** Opens the list of the keyboard shortcuts. */
    showShortcuts: () => void;
}) => {
    const theme = useTheme();
    const { rows, conversations } = usePaletteEntries(open);

    const run = (action: () => void) => () => {
        onOpenChange(false);
        action();
    };

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                closeButton={false}
                aria-describedby={undefined}
                className="top-[14vh] w-[min(36rem,calc(100vw-2rem))] overflow-hidden p-0"
            >
                <DialogTitle className="sr-only">Search and go to</DialogTitle>
                {/* The words a person types must be in the entry: a loose match would list every Ticket. */}
                <Command filter="contains">
                    <CommandInput
                        // Escape closes the palette at the first press, as its footer says, also with words
                        // in the field.
                        onKeyDownCapture={(event) => {
                            if (event.key !== "Escape") return;

                            event.preventDefault();
                            event.stopPropagation();
                            onOpenChange(false);
                        }}
                        aria-label="Search the places, the Tickets and the conversations"
                        placeholder="Go to a place, a Ticket, a conversation…"
                    />
                    <CommandEmpty>Nothing has these words.</CommandEmpty>
                    <CommandList>
                        <CommandGroup heading="Go to">
                            {DESTINATIONS.map((destination, index) => (
                                <CommandItem
                                    key={destination.view}
                                    value={`go ${destination.view}`}
                                    label={destination.label}
                                    keywords={[destination.does]}
                                    onSelect={run(() => go(destination.view))}
                                >
                                    <ArrowRight />
                                    <PaletteText className="shrink-0" />
                                    <span className="truncate text-sm text-ink-3">
                                        {destination.does}
                                    </span>
                                    <CommandAside>
                                        <Kbd>{index + 1}</Kbd>
                                    </CommandAside>
                                </CommandItem>
                            ))}
                            {DESTINATIONS.flatMap((destination) =>
                                destination.sections.map((section) => (
                                    <CommandItem
                                        key={`${destination.view}/${section.path}`}
                                        value={`go ${destination.view}/${section.path}`}
                                        label={section.label}
                                        keywords={[
                                            destination.label,
                                            ...section.keywords,
                                        ]}
                                        onSelect={run(() =>
                                            go(destination.view, section.path)
                                        )}
                                    >
                                        <CornerDownRight />
                                        {/* The breadcrumb of a section: its destination, then its name. */}
                                        <span className="text-ink-3">
                                            {destination.label}
                                        </span>
                                        <PaletteText />
                                    </CommandItem>
                                ))
                            )}
                        </CommandGroup>
                        <CommandGroup heading="Do">
                            <CommandItem
                                value="do new request"
                                label="New request: ask haumea in a new conversation"
                                keywords={["ask", "message", "conversation"]}
                                onSelect={run(() => go("ask"))}
                            >
                                <MessageSquarePlus />
                                New request
                            </CommandItem>
                            <CommandItem
                                value="do retry paused"
                                label="Retry the paused work"
                                keywords={["parked", "queues", "recovery"]}
                                onSelect={run(() => void retryPaused())}
                            >
                                <Play />
                                Retry the paused work
                            </CommandItem>
                            <CommandItem
                                value="do shortcuts"
                                label="Show the keyboard shortcuts"
                                keywords={["keys", "help"]}
                                onSelect={run(showShortcuts)}
                            >
                                <Keyboard />
                                Show the keyboard shortcuts
                                <CommandAside>
                                    <Kbd>?</Kbd>
                                </CommandAside>
                            </CommandItem>
                            <CommandItem
                                value="do theme"
                                label="Change the theme"
                                keywords={["light", "dark", "system"]}
                                onSelect={(event) => {
                                    // The palette stays open: a person sees the theme change and may go on.
                                    event.preventDefault();
                                    setTheme(nextTheme(theme));
                                }}
                            >
                                <SunMoon />
                                {THEME_WORDS[theme]}
                            </CommandItem>
                        </CommandGroup>
                        <InspectEntries open={open} run={run} />
                        {rows.length > 0 && (
                            <CommandGroup heading="Work">
                                {rows.map((row) => (
                                    <CommandItem
                                        key={row.id}
                                        value={`work ${row.id}`}
                                        label={row.title}
                                        keywords={[
                                            row.actor,
                                            row.id,
                                            row.latest?.text ?? "",
                                        ]}
                                        onSelect={run(() => go("work", row.id))}
                                    >
                                        <ListTodo />
                                        <PaletteText className="flex-1" />
                                        <CommandAside className="flex items-center gap-3">
                                            <State {...ticketState(row)} />
                                            {row.ended !== undefined &&
                                                ago(row.ended.at)}
                                        </CommandAside>
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}
                        {conversations.length > 0 && (
                            <CommandGroup heading="Conversations">
                                {conversations.map((entry) => (
                                    <CommandItem
                                        key={entry.id}
                                        value={`conversation ${entry.id}`}
                                        label={entry.title}
                                        keywords={[entry.id]}
                                        onSelect={run(() =>
                                            go("ask", entry.id)
                                        )}
                                    >
                                        <MessageSquare />
                                        <span className="min-w-0 flex-1 truncate">
                                            {entry.title}
                                        </span>
                                        <CommandAside>
                                            {ago(entry.at)}
                                        </CommandAside>
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        )}
                    </CommandList>
                    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-4 py-2 text-xs text-ink-3">
                        <span>
                            <Kbd>↑</Kbd> <Kbd>↓</Kbd> move
                        </span>
                        <span>
                            <Kbd>Enter</Kbd> choose
                        </span>
                        <span>
                            <Kbd>Esc</Kbd> close
                        </span>
                    </p>
                </Command>
            </DialogContent>
        </Dialog>
    );
};
