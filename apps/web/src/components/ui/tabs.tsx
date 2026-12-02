// Owns the dashboard's tabs over ui-sdk's Tabs: a row of names with a line under the chosen one, that scrolls
// sideways inside itself on a narrow screen, and a segmented control for two to four choices of one value.
import * as Segment from "@ui-sdk/react/segmented-control";
import * as Part from "@ui-sdk/react/tabs";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { StyledProps } from "./props";

/** Holds the chosen tab. Keep `value` in the URL (`useUrlState`), so a reload shows the same tab. */
export const Tabs = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.Tabs>>) => (
    <Part.Tabs className={cn("flex min-w-0 flex-col", className)} {...props} />
);

/** The row of tabs. It scrolls sideways alone: the page under it never moves. Give it an `aria-label`. */
export const TabsList = ({
    className,
    children,
    ...props
}: StyledProps<ComponentProps<typeof Part.TabsList>>) => (
    <div className="max-w-full overflow-x-auto border-b border-line [scrollbar-width:none]">
        <Part.TabsList
            className={cn("relative flex w-max gap-5", className)}
            {...props}
        >
            {children}
            <Part.TabsIndicator className="absolute bottom-0 left-(--active-tab-left) h-0.5 w-(--active-tab-width) bg-ink transition-[left,width] duration-(--base)" />
        </Part.TabsList>
    </div>
);

export const Tab = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.TabsTab>>) => (
    <Part.TabsTab
        className={cn(
            "h-9 text-base whitespace-nowrap text-ink-3 transition-colors hover:text-ink data-selected:font-medium data-selected:text-ink",
            className
        )}
        {...props}
    />
);

export const TabPanel = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof Part.TabsPanel>>) => (
    <Part.TabsPanel
        className={cn("min-w-0 pt-6 outline-none", className)}
        {...props}
    />
);

/**
 * How many things a tab or a choice holds, beside its name: small, quiet digits, never brackets. A count is a
 * detail of the name, so a screen reader hears "Sources 2".
 */
export const Count = ({ children }: { children: number }) => (
    <>
        {/* A space in the text, so the name reads "Sources 2" and not "Sources2". */}{" "}
        <span
            data-slot="count"
            className="ml-0.5 text-xs font-normal text-ink-3 tabular-nums"
        >
            {children}
        </span>
    </>
);

/**
 * One value out of a few, as a row of buttons with a marker that slides to the choice. For a filter of a list or
 * a mode. Arrow keys move the choice.
 */
export const Segmented = <Value extends string>({
    value,
    onValueChange,
    options,
    className,
    "aria-label": label,
}: {
    value: Value;
    onValueChange: (value: Value) => void;
    options: readonly { value: Value; label: ReactNode }[];
    className?: string;
    "aria-label": string;
}) => (
    <Segment.SegmentedControl
        aria-label={label}
        value={value}
        onValueChange={(next) => {
            const chosen = options.find((option) => option.value === next);

            if (chosen !== undefined) onValueChange(chosen.value);
        }}
        className={cn(
            "relative isolate inline-flex h-8 max-w-full items-center overflow-x-auto rounded-md bg-sunken p-0.5 [scrollbar-width:none]",
            className
        )}
    >
        <Segment.SegmentedControlIndicator className="absolute top-0.5 bottom-0.5 left-(--segmented-control-indicator-left,0) -z-10 w-(--segmented-control-indicator-width,0) rounded-[4px] bg-surface shadow-[0_0_0_1px_var(--line)] transition-[left,width] duration-(--base)" />
        {options.map((option) => (
            <Segment.SegmentedControlItem
                key={option.value}
                value={option.value}
                className="h-7 rounded-[4px] px-2.5 text-sm whitespace-nowrap text-ink-2 transition-colors hover:text-ink data-checked:text-ink"
            >
                {option.label}
            </Segment.SegmentedControlItem>
        ))}
    </Segment.SegmentedControl>
);
