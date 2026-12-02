// Owns the dashboard's select over ui-sdk's Select: one value out of a list that opens beside its trigger.
import * as Part from "@ui-sdk/react/select";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** One choice of a select. */
export interface Choice<Value extends string = string> {
    value: Value;
    label: string;
}

/** A select of one value. `aria-label` names it; the trigger shows the chosen label. */
export const Select = <Value extends string>({
    value,
    onValueChange,
    options,
    className,
    "aria-label": label,
}: {
    value: Value;
    onValueChange: (value: Value) => void;
    options: readonly Choice<Value>[];
    className?: string;
    "aria-label": string;
}) => (
    <Part.Select
        items={[...options]}
        value={value}
        onValueChange={(next) => {
            const chosen = options.find((option) => option.value === next);

            if (chosen !== undefined) onValueChange(chosen.value);
        }}
    >
        <Part.SelectTrigger
            aria-label={label}
            className={cn(
                "inline-flex h-8 items-center justify-between gap-2 rounded-md border border-edge bg-surface px-2.5 text-sm text-ink transition-colors hover:border-ink-2 aria-expanded:border-ink-2 max-sm:h-10",
                className
            )}
        >
            {/* The label of the chosen value, also of the one whose value is empty ("Anyone"). */}
            <span className="truncate">
                {options.find((option) => option.value === value)?.label ??
                    value}
            </span>
            <ChevronDown aria-hidden="true" className="size-3.5 text-ink-3" />
        </Part.SelectTrigger>
        <Part.SelectContent
            sideOffset={4}
            className="max-h-(--available-height) min-w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-pop transition-[opacity,scale] duration-(--fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0"
        >
            {options.map((option) => (
                <Part.SelectItem
                    key={option.value}
                    value={option.value}
                    className="flex h-8 cursor-default items-center gap-3 rounded-md px-2 text-sm select-none data-highlighted:bg-hover"
                >
                    {option.label}
                    <Part.SelectItemIndicator className="ml-auto">
                        <Check aria-hidden="true" className="size-3.5" />
                    </Part.SelectItemIndicator>
                </Part.SelectItem>
            ))}
        </Part.SelectContent>
    </Part.Select>
);
