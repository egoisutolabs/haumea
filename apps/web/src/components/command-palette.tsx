// The command palette (Cmd or Ctrl and K): go to a view, open a Ticket or a conversation by its words, change the
// theme. Every place of the dashboard is two keys away.
import { useQuery } from "@tanstack/react-query";
import {
    ListChecks,
    MessageSquarePlus,
    MessagesSquare,
    SunMoon,
} from "lucide-react";
import type { ReactNode } from "react";
import { WaitBadge } from "@/components/status";
import { useTicketSheet } from "@/components/ticket-sheet";
import {
    Command,
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandShortcut,
} from "@/components/ui/command";
import { api } from "@/lib/api";
import { ago } from "@/lib/format";
import { go, type View } from "@/lib/route";
import { nextTheme, setTheme, useTheme } from "@/lib/theme";

export const CommandPalette = ({
    open,
    onOpenChange,
    views,
}: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    views: { view: View; label: string; icon: ReactNode }[];
}) => {
    const sheet = useTicketSheet();
    const theme = useTheme();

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

    const run = (action: () => void) => () => {
        onOpenChange(false);
        action();
    };

    const rows = [
        ...(tickets.data ?? []),
        ...(ended.data ?? []).slice().reverse().slice(0, 30),
    ];

    return (
        <CommandDialog
            open={open}
            onOpenChange={onOpenChange}
            title="Go to"
            description="Search the views, the Tickets and the conversations."
        >
            <Command>
                <CommandInput placeholder="Go to a view, a Ticket, a conversation…" />
                <CommandList>
                    <CommandEmpty>Nothing has these words.</CommandEmpty>
                    <CommandGroup heading="Views">
                        {views.map((item, index) => (
                            <CommandItem
                                key={item.view}
                                value={`view ${item.label}`}
                                onSelect={run(() => go(item.view))}
                            >
                                {item.icon}
                                {item.label}
                                <CommandShortcut>{index + 1}</CommandShortcut>
                            </CommandItem>
                        ))}
                    </CommandGroup>
                    <CommandGroup heading="Actions">
                        <CommandItem
                            value="new conversation ask haumea"
                            onSelect={run(() => go("ask"))}
                        >
                            <MessageSquarePlus />
                            Ask haumea in a new conversation
                        </CommandItem>
                        <CommandItem
                            value="theme light dark system"
                            onSelect={() => setTheme(nextTheme(theme))}
                        >
                            <SunMoon />
                            Theme: {theme}
                        </CommandItem>
                    </CommandGroup>
                    {rows.length > 0 && (
                        <CommandGroup heading="Tickets">
                            {rows.map((row) => (
                                <CommandItem
                                    key={row.id}
                                    value={`ticket ${row.title} ${row.actor} ${row.id}`}
                                    onSelect={run(() => sheet.open(row.id))}
                                >
                                    <ListChecks />
                                    <span className="min-w-0 flex-1 truncate">
                                        {row.title}
                                    </span>
                                    {row.open ? (
                                        <WaitBadge on={row.waiting.on} />
                                    ) : (
                                        <span className="text-xs text-muted-foreground">
                                            ended {ago(row.ended?.at)}
                                        </span>
                                    )}
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    )}
                    {(conversations.data ?? []).length > 0 && (
                        <CommandGroup heading="Conversations">
                            {(conversations.data ?? []).map((entry) => (
                                <CommandItem
                                    key={entry.id}
                                    value={`conversation ${entry.title} ${entry.id}`}
                                    onSelect={run(() => go("ask", entry.id))}
                                >
                                    <MessagesSquare />
                                    <span className="min-w-0 flex-1 truncate">
                                        {entry.title}
                                    </span>
                                    <span className="text-xs text-muted-foreground">
                                        {ago(entry.at)}
                                    </span>
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    )}
                </CommandList>
            </Command>
        </CommandDialog>
    );
};
