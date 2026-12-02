// Owns the dashboard's menu over ui-sdk's Menu: a short list of actions and places behind one button.
import * as Part from "@ui-sdk/react/menu";
import type { ReactElement, ReactNode } from "react";
import { cn } from "@/lib/utils";

const ITEM =
    "flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 py-1 text-sm text-ink select-none outline-none data-highlighted:bg-hover data-disabled:text-ink-3";

/** A menu. `trigger` is the button that opens it, such as `<Button />`; `label` is what the button says. */
export const Menu = ({
    trigger,
    label,
    children,
    className,
}: {
    trigger: ReactElement;
    label: ReactNode;
    children: ReactNode;
    className?: string;
}) => (
    <Part.Menu>
        <Part.MenuTrigger render={trigger}>{label}</Part.MenuTrigger>
        <Part.MenuContent
            sideOffset={4}
            align="end"
            className={cn(
                "z-50 max-h-(--available-height) min-w-52 origin-(--transform-origin) overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-pop transition-[opacity,scale] duration-(--fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0",
                className
            )}
        >
            {children}
        </Part.MenuContent>
    </Part.Menu>
);

/** One entry. With `href` it is a link, which a middle click opens in a new tab; with `onSelect` an action. */
export const MenuItem = ({
    children,
    href,
    onSelect,
    className,
}: {
    children: ReactNode;
    href?: string;
    onSelect?: () => void;
    className?: string;
}) => (
    <Part.MenuItem
        {...(href === undefined ? {} : { render: <a href={href} /> })}
        {...(onSelect === undefined ? {} : { onSelect })}
        className={cn(ITEM, className)}
    >
        {children}
    </Part.MenuItem>
);

/** The name of a group of entries. */
export const MenuLabel = ({ children }: { children: ReactNode }) => (
    <Part.MenuGroupLabel className="px-2 pt-1.5 pb-1 text-xs text-ink-3">
        {children}
    </Part.MenuGroupLabel>
);

/** A group of entries under one name. */
export const MenuGroup = ({ children }: { children: ReactNode }) => (
    <Part.MenuGroup>{children}</Part.MenuGroup>
);

export const MenuSeparator = () => (
    <Part.MenuSeparator className="my-1 h-px bg-line" />
);
