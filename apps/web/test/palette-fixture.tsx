// Owns a controlled command palette for keyboard regression tests.
import { useState } from "react";
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/** Offers a disabled command between two navigation commands. */
export function Palette({ pick }: { pick: (value: string) => void }) {
    const [open, setOpen] = useState(false);

    return (
        <>
            <button onClick={() => setOpen(true)}>Go to</button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent closeButton={false}>
                    <DialogTitle className="sr-only">Go to</DialogTitle>
                    <Command>
                        <CommandInput aria-label="Search commands" />
                        <CommandEmpty>No matching commands</CommandEmpty>
                        <CommandList>
                            <CommandGroup heading="Views">
                                <CommandItem
                                    value="overview"
                                    label="Overview"
                                    onSelect={() => {
                                        pick("overview");
                                        setOpen(false);
                                    }}
                                >
                                    Overview
                                </CommandItem>
                                <CommandItem value="disabled" disabled>
                                    Unavailable
                                </CommandItem>
                                <CommandItem
                                    value="tickets"
                                    label="Tickets"
                                    keywords={["work"]}
                                    onSelect={() => {
                                        pick("tickets");
                                        setOpen(false);
                                    }}
                                >
                                    Tickets
                                </CommandItem>
                            </CommandGroup>
                        </CommandList>
                    </Command>
                </DialogContent>
            </Dialog>
        </>
    );
}
