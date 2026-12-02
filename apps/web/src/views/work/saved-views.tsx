// Owns the saved views of Work: a small menu of named filters. Two come with the page ("Needs me", "Failed this
// week"); a person keeps the filters of the list under a name of their own, in this browser. A view is a link.
import { Bookmark } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
    Dialog,
    DialogActions,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
    Menu,
    MenuGroup,
    MenuItem,
    MenuLabel,
    MenuSeparator,
} from "@/components/ui/menu";
import { toast } from "@/components/ui/toast";
import { type SavedView, useSavedViews } from "@/lib/saved-views";
import { hrefOf } from "@/lib/route";

/** The views every person has. */
export const BUILT_IN: readonly SavedView[] = [
    { name: "Needs me", query: { state: "person" } },
    {
        name: "Failed this week",
        query: { state: "ended", outcome: "failed", since: "7d" },
    },
];

const hrefOfView = (view: SavedView): string =>
    hrefOf({ view: "work", query: view.query });

/** The dialog that asks for the name of a new view. */
const NameView = ({
    open,
    onClose,
    onSave,
}: {
    open: boolean;
    onClose: () => void;
    onSave: (name: string) => void;
}) => {
    const [name, setName] = useState("");

    return (
        <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
            <DialogContent>
                <DialogTitle>Save these filters as a view</DialogTitle>
                <DialogDescription>
                    The view keeps the search and the filters of the list under
                    a name, in this browser. A view with the same name is
                    replaced.
                </DialogDescription>
                <form
                    className="mt-4 space-y-4"
                    onSubmit={(event) => {
                        event.preventDefault();

                        if (name.trim() === "") return;

                        onSave(name.trim());
                        setName("");
                    }}
                >
                    <Input
                        autoFocus
                        aria-label="Name of the view"
                        placeholder="Such as: CI work of this month"
                        value={name}
                        maxLength={60}
                        onChange={(event) => setName(event.target.value)}
                    />
                    <DialogActions>
                        <Button onClick={onClose}>Cancel</Button>
                        <Button
                            type="submit"
                            variant="primary"
                            disabled={name.trim() === ""}
                        >
                            Save the view
                        </Button>
                    </DialogActions>
                </form>
            </DialogContent>
        </Dialog>
    );
};

/**
 * The menu of the views. `current` are the filters of the list now: what "Save" keeps. Without a filter there is
 * nothing to keep, and the entry says so.
 */
export const SavedViews = ({
    current,
}: {
    current: Record<string, string>;
}) => {
    const { views, save, remove } = useSavedViews("work");
    const [naming, setNaming] = useState(false);
    const filtered = Object.keys(current).length > 0;

    return (
        <>
            <Menu
                trigger={<Button aria-label="Saved views" />}
                label={
                    <>
                        <Bookmark /> Views
                    </>
                }
            >
                <MenuGroup>
                    <MenuLabel>Views</MenuLabel>
                    {[...BUILT_IN, ...views].map((view) => (
                        <MenuItem key={view.name} href={hrefOfView(view)}>
                            {view.name}
                        </MenuItem>
                    ))}
                </MenuGroup>
                <MenuSeparator />
                <MenuItem
                    {...(filtered ? { onSelect: () => setNaming(true) } : {})}
                    className={filtered ? "" : "text-ink-3"}
                >
                    {filtered
                        ? "Save these filters as a view…"
                        : "Set a filter to save it as a view"}
                </MenuItem>
                {views.length > 0 && (
                    <MenuGroup>
                        <MenuLabel>Remove a view of yours</MenuLabel>
                        {views.map((view) => (
                            <MenuItem
                                key={view.name}
                                onSelect={() => {
                                    remove(view.name);
                                    toast.success(
                                        `The view ${view.name} is removed`
                                    );
                                }}
                            >
                                Remove {view.name}
                            </MenuItem>
                        ))}
                    </MenuGroup>
                )}
            </Menu>
            <NameView
                open={naming}
                onClose={() => setNaming(false)}
                onSave={(name) => {
                    save({ name, query: current });
                    setNaming(false);
                    toast.success(`The view ${name} is saved`);
                }}
            />
        </>
    );
};
