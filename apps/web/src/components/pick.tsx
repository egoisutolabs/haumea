// Owns a field that finds one name in a list by typing, over ui-sdk's Combobox: the list narrows as a person
// types and marks what matched. A name that is not in the list can be kept as typed.
import {
    Combobox,
    ComboboxContent,
    ComboboxEmpty,
    ComboboxInput,
    ComboboxItem,
    ComboboxItemText,
    ComboboxLabel,
    ComboboxList,
} from "@ui-sdk/react/combobox";
import { cn } from "@/lib/utils";

/**
 * Picks one of `options`, shown as code. `value` is the chosen name, or the text a person typed when no option
 * has it; an empty text is no choice.
 */
export const Pick = ({
    label,
    value,
    onValueChange,
    options,
    placeholder,
    empty,
    className,
}: {
    label: string;
    value: string;
    onValueChange: (value: string) => void;
    options: readonly string[];
    placeholder?: string;
    /** What the list says when no option has the typed text. */
    empty: string;
    className?: string;
}) => (
    <Combobox
        allowCustomValue
        autoHighlight
        value={value === "" ? null : value}
        onValueChange={(next) => onValueChange(next ?? "")}
    >
        <div className={cn("flex min-w-0 flex-col gap-1", className)}>
            <ComboboxLabel className="text-xs font-medium text-ink-2">
                {label}
            </ComboboxLabel>
            <ComboboxInput
                placeholder={placeholder}
                className="h-8 w-full min-w-0 rounded-md border border-line-strong bg-surface px-2.5 font-mono text-sm text-ink transition-[border-color,box-shadow] placeholder:font-sans placeholder:text-ink-3 hover:border-ink-3 focus-visible:border-signal focus-visible:ring-2 focus-visible:ring-signal/25 focus-visible:outline-none"
            />
        </div>
        <ComboboxContent
            sideOffset={4}
            className="max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-y-auto rounded-lg border border-line bg-surface p-1 text-ink shadow-pop transition-[opacity,scale] duration-(--fast) data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:opacity-0"
        >
            <ComboboxEmpty className="px-2 py-1.5 text-sm text-ink-3">
                {empty}
            </ComboboxEmpty>
            <ComboboxList>
                {options.map((option) => (
                    <ComboboxItem
                        key={option}
                        value={option}
                        className="flex h-8 cursor-default items-center rounded-md px-2 font-mono text-sm select-none data-highlighted:bg-hover"
                    >
                        <ComboboxItemText>
                            {(state) =>
                                state.segments.map((segment, index) =>
                                    segment.match ? (
                                        <mark
                                            key={index}
                                            className="bg-transparent font-semibold text-ink underline decoration-signal underline-offset-4"
                                        >
                                            {segment.text}
                                        </mark>
                                    ) : (
                                        segment.text
                                    )
                                )
                            }
                        </ComboboxItemText>
                    </ComboboxItem>
                ))}
            </ComboboxList>
        </ComboboxContent>
    </Combobox>
);
