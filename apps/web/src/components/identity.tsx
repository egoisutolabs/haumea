// Owns the line that says who an answer of this page is recorded as. The dashboard has no sign-in: an answer is
// recorded as given at the dashboard on this machine. A person can give this browser a name; haumea records it
// as a name that was claimed, never as a person it knows.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverClose } from "@/components/ui/popover";
import { setClaimedName, useClaimedName } from "@/lib/identity";
import { cn } from "@/lib/utils";

/** What the record of an answer from this browser says. */
export const recordedAs = (name: string): string =>
    name === ""
        ? "Recorded as answered at the dashboard on this machine."
        : `Recorded as answered at the dashboard on this machine, by "${name}" (a name given here, not checked).`;

/** The line, with the popover that sets the name of this browser. */
export const NameLine = ({ className }: { className?: string }) => {
    const name = useClaimedName();
    const [draft, setDraft] = useState(name);
    const [open, setOpen] = useState(false);

    return (
        <p className={cn("text-xs text-ink-3", className)}>
            {recordedAs(name)}{" "}
            <Popover
                open={open}
                onOpenChange={(next) => {
                    setOpen(next);

                    if (next) setDraft(name);
                }}
                title="Your name in this browser"
                trigger={
                    <button
                        type="button"
                        className="rounded-sm font-medium text-ink-2 underline decoration-line-strong underline-offset-4 hover:text-ink"
                    />
                }
                label={name === "" ? "Set a name" : "Change the name"}
            >
                <p className="text-sm text-ink-2">
                    The dashboard has no sign-in, so haumea cannot know who
                    answers here. A name you give is kept in this browser, sent
                    with each answer, and recorded as a name that was given, not
                    as a person haumea checked.
                </p>
                <form
                    className="flex gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        setClaimedName(draft);
                        setOpen(false);
                    }}
                >
                    <Input
                        value={draft}
                        onChange={(event) => setDraft(event.target.value)}
                        aria-label="Your name in this browser"
                        placeholder="Such as Dana"
                        maxLength={80}
                    />
                    <Button type="submit" variant="primary">
                        Keep
                    </Button>
                </form>
                <PopoverClose className="sr-only">Close</PopoverClose>
            </Popover>
        </p>
    );
};
