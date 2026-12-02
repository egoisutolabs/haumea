// Owns a list of choices that stays in view, over ui-sdk's Listbox: one tab stop, the arrow keys move, typing
// finds an option, and Enter, Space or a press chooses. The keys only move; a choice is one deliberate press.
import { Listbox, ListboxItem } from "@ui-sdk/react/listbox";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The list. `value` is the chosen option, if any; `onChoose` runs when a person chooses another one. */
export const OptionList = ({
    label,
    value,
    onChoose,
    children,
    className,
}: {
    label: string;
    value: string | undefined;
    onChoose: (value: string) => void;
    children: ReactNode;
    className?: string;
}) => (
    <Listbox
        aria-label={label}
        activation="manual"
        value={value ?? null}
        onValueChange={(next) => {
            if (typeof next === "string") onChoose(next);
        }}
        {...(className === undefined ? {} : { className })}
    >
        {children}
    </Listbox>
);

/**
 * One option. `text` is what typing finds, when the content is more than plain text. With `href` the option is a
 * link: a press or Enter follows it, and a middle click opens it in a new tab, while the arrow keys still only
 * move.
 */
export const Option = ({
    value,
    text,
    href,
    children,
    className,
}: {
    value: string;
    text?: string;
    href?: string;
    children: ReactNode;
    className?: string;
}) => (
    <ListboxItem
        value={value}
        {...(text === undefined ? {} : { label: text })}
        {...(href === undefined ? {} : { render: <a href={href} /> })}
        className={cn(
            "block cursor-default rounded-md px-2 py-1.5 outline-none transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-signal data-highlighted:bg-hover data-selected:bg-hover",
            className
        )}
    >
        {children}
    </ListboxItem>
);
