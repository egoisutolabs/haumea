// Owns the list of the keyboard shortcuts, and the dialog that shows it (the `?` key). The list is read from
// ui-sdk's shortcut registry when the dialog opens, so a shortcut that a view registers is in it; the keys that
// belong to a field are named here.
import { shortcuts } from "@ui-sdk/react/shortcuts";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";

/** One shortcut: its keys as a person presses them, and what it does. */
export interface Shortcut {
    keys: string[];
    does: string;
}

/** The keys that work inside a field or a list, which the registry does not hold. */
export const FIELD_KEYS: Shortcut[] = [
    { keys: ["Enter"], does: "Send the message (in Ask)" },
    { keys: ["Shift Enter"], does: "Make a new line (in Ask)" },
    { keys: ["↑", "↓"], does: "Move in a list, in the palette, in a trace" },
    {
        keys: ["Esc"],
        does: "Close the palette, a panel or a dialog; clear a search",
    },
];

/** The shortcuts that can run now, with what each does. One with no description is left out. */
export const registered = (): Shortcut[] =>
    shortcuts
        .list()
        .flatMap((entry) =>
            entry.description === undefined
                ? []
                : [{ keys: [entry.hint], does: entry.description }]
        );

/**
 * Lists the shortcuts: the ones the page registered, then the keys of a field. `rows` are the registered ones,
 * read before the dialog opens: while a dialog is open the page's shortcuts are paused, and the registry lists
 * none. No rows means the dialog is closed.
 */
export const ShortcutsDialog = ({
    rows,
    onClose,
}: {
    rows: Shortcut[] | undefined;
    onClose: () => void;
}) => (
    <Dialog
        open={rows !== undefined}
        onOpenChange={(open) => !open && onClose()}
    >
        <DialogContent>
            <DialogTitle>Keyboard shortcuts</DialogTitle>
            <DialogDescription>
                A key without Cmd or Ctrl works when the cursor is not in a
                field.
            </DialogDescription>
            <dl className="mt-4 space-y-1.5 text-sm">
                {[...(rows ?? []), ...FIELD_KEYS].map((row) => (
                    <div
                        key={row.does}
                        className="flex items-baseline justify-between gap-4"
                    >
                        <dd className="text-ink-2">{row.does}</dd>
                        <dt className="flex shrink-0 items-center gap-1">
                            {row.keys.map((key) => (
                                <Kbd key={key}>{key}</Kbd>
                            ))}
                        </dt>
                    </div>
                ))}
            </dl>
        </DialogContent>
    </Dialog>
);
