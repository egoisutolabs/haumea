// Owns the parts of a command list over ui-sdk's Command: a search field, groups of commands that the typing
// filters and ranks, and the keys beside a command. The palette composes them inside a Dialog.
import * as Part from "@ui-sdk/react/command";
import { Search } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { StyledProps } from "./props";

/** Holds the search text and the highlighted command. `onAction` gets the value of the command that ran. */
export const Command = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.Command>>) => (
    <Part.Command
        className={cn("flex min-h-0 flex-col", className)}
        {...props}
    />
);

/** The search field of the list. Give it an `aria-label`. */
export const CommandInput = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.CommandInput>>) => (
    <div className="flex items-center gap-2.5 border-b border-line px-4">
        <Search aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
        <Part.CommandInput
            className={cn(
                "h-12 w-full bg-transparent text-lg outline-none placeholder:text-ink-3",
                className
            )}
            {...props}
        />
    </div>
);

export const CommandList = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.CommandList>>) => (
    <Part.CommandList
        className={cn(
            "max-h-[min(24rem,50vh)] scroll-py-2 overflow-y-auto p-2 outline-none",
            className
        )}
        {...props}
    />
);

/** What the list says when no command has the typed words. */
export const CommandEmpty = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.CommandEmpty>>) => (
    <Part.CommandEmpty
        className={cn(
            "px-4 text-sm text-ink-2 data-empty:py-6 data-empty:text-center",
            className
        )}
        {...props}
    />
);

/** Commands under one heading. The group leaves the list when the typing leaves it empty. */
export const CommandGroup = ({
    heading,
    children,
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.CommandGroup>> & {
    heading: ReactNode;
}) => (
    <Part.CommandGroup className={cn("pb-1", className)} {...props}>
        <Part.CommandGroupLabel className="px-2 pt-2 pb-1 text-xs text-ink-3">
            {heading}
        </Part.CommandGroupLabel>
        {children}
    </Part.CommandGroup>
);

/**
 * One command. `value` is unique in the list; `label` and `keywords` are the words the search matches. `onSelect`
 * runs it.
 */
export const CommandItem = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.CommandItem>>) => (
    <Part.CommandItem
        className={cn(
            "flex h-9 cursor-default items-center gap-2.5 rounded-md px-2 text-base text-ink select-none data-highlighted:bg-hover data-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-ink-3",
            className
        )}
        {...props}
    />
);

/** What a command says beside its name: its keys, or a state. */
export const CommandAside = ({
    className,
    ...props
}: ComponentProps<"span">) => (
    <span
        className={cn("ml-auto shrink-0 pl-3 text-xs text-ink-3", className)}
        {...props}
    />
);
