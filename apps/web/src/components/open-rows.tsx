// Owns the list of things a person inspects: rows divided by lines, each with its state, its name and one line,
// and the detail of one row open under it. It is ui-sdk's Accordion; the open row is a part of the address, so a
// link, a reload and Back keep it.
import * as Part from "@ui-sdk/react/accordion";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { type Tone } from "@/lib/words/tones";

/** The state of a row that is no recorded state of haumea: the word a person reads and the tone of its dot. */
export interface RowWord {
    word: string;
    tone: Tone;
}

/**
 * The list. `open` is the value of the open row, or nothing; `onOpen` gets the row a person opened, or nothing
 * when they closed it.
 */
export const OpenRows = ({
    open,
    onOpen,
    children,
    "aria-label": label,
    className,
}: {
    open: string | undefined;
    onOpen: (value: string | undefined) => void;
    children: ReactNode;
    "aria-label": string;
    className?: string;
}) => (
    <Part.Accordion
        collapsible
        value={open === undefined ? [] : [open]}
        onValueChange={(value: string[]) => onOpen(value[0])}
        role="list"
        aria-label={label}
        className={cn("min-w-0", className)}
    >
        {children}
    </Part.Accordion>
);

/**
 * One row. The whole line opens it. `state` is the dot and the word, `title` the name, `line` what a person
 * reads without opening, `meta` a detail at the right. The children are the detail.
 */
export const OpenRow = ({
    value,
    state,
    title,
    line,
    meta,
    actions,
    children,
    className,
}: {
    value: string;
    state: ReactNode;
    title: ReactNode;
    line?: ReactNode;
    meta?: ReactNode;
    /** Controls of the row, such as a copy button. They stand beside the line and do not open the row. */
    actions?: ReactNode;
    children: ReactNode;
    className?: string;
}) => (
    <Part.AccordionItem
        value={value}
        role="listitem"
        className={cn(
            "border-b border-line last:border-0 data-open:bg-[color-mix(in_oklch,var(--hover),transparent_55%)]",
            className
        )}
    >
        <Part.AccordionHeader
            render={<div />}
            className="flex min-w-0 items-start"
        >
            <Part.AccordionTrigger className="group flex min-w-0 flex-1 items-start gap-x-2 rounded-sm py-2.5 pr-2 pl-1 text-left transition-colors hover:bg-hover">
                <ChevronRight
                    aria-hidden="true"
                    className="mt-1 size-3.5 shrink-0 text-ink-3 transition-[rotate] duration-(--fast) group-data-open:rotate-90"
                />
                <span className="flex min-w-0 flex-1 items-start gap-x-3 gap-y-0.5 max-sm:flex-wrap">
                    <span className="w-32 shrink-0 pt-px max-sm:w-full">
                        {state}
                    </span>
                    <span className="min-w-0 flex-1 max-sm:basis-full">
                        <span className="block text-base break-words text-ink">
                            {title}
                        </span>
                        {line !== undefined && (
                            <span className="block text-sm break-words text-ink-2">
                                {line}
                            </span>
                        )}
                    </span>
                    {meta !== undefined && (
                        <span className="shrink-0 pt-px text-right text-xs whitespace-nowrap text-ink-3 max-sm:hidden">
                            {meta}
                        </span>
                    )}
                </span>
            </Part.AccordionTrigger>
            {actions !== undefined && (
                <div className="flex shrink-0 items-center gap-1 py-2 pr-1">
                    {actions}
                </div>
            )}
        </Part.AccordionHeader>
        <Part.AccordionPanel className="h-(--accordion-panel-height) overflow-hidden transition-[height] duration-(--base) data-starting-style:h-0 data-ending-style:h-0">
            <div className="space-y-4 pt-1 pr-2 pb-4 pl-[1.625rem] sm:pl-[10.375rem]">
                {children}
            </div>
        </Part.AccordionPanel>
    </Part.AccordionItem>
);

/** One named part of a row's detail: a small label, and what it holds under it. */
export const Detail = ({
    label,
    children,
    aside,
}: {
    label: string;
    children: ReactNode;
    aside?: ReactNode;
}) => (
    <div className="min-w-0 space-y-1.5">
        <div className="flex items-center justify-between gap-3">
            <h4 className="text-xs font-medium text-ink-3">{label}</h4>
            {aside}
        </div>
        {children}
    </div>
);

/** Facts as a list of a name and its value, divided by lines. A long value wraps inside its own column. */
export const Facts = ({
    children,
    className,
    "aria-label": label,
}: {
    children: ReactNode;
    className?: string;
    "aria-label"?: string;
}) => (
    <dl aria-label={label} className={cn("min-w-0", className)}>
        {children}
    </dl>
);

/** One fact. `under` is a quiet line below the value: where it comes from, how to change it. */
export const Fact = ({
    label,
    children,
    under,
}: {
    label: ReactNode;
    children: ReactNode;
    under?: ReactNode;
}) => (
    <div className="grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)] items-baseline gap-x-4 gap-y-0.5 border-b border-line py-2 text-sm last:border-0 max-sm:grid-cols-1">
        <dt className="min-w-0 text-ink-2">{label}</dt>
        <dd className="min-w-0 break-words text-ink">
            {children}
            {under !== undefined && (
                <span className="mt-0.5 block text-xs text-ink-3">{under}</span>
            )}
        </dd>
    </div>
);
