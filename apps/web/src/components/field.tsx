// Owns a labeled text field over ui-sdk's Field: the label, one line of help and the error are tied to the
// control, so a screen reader hears the error with the field and the field turns red with it.
import {
    Field,
    FieldDescription,
    FieldError,
    FieldLabel,
} from "@ui-sdk/react/field";
import type { ReactNode } from "react";
import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * A text field with its label and, when `error` is a sentence, that error under it. `hideLabel` keeps the label
 * for a screen reader only, for a field whose column or row names it; `"wide"` does so from a tablet's width up,
 * where a column heading names the field, and shows the label on a phone. `problem` names the field for a jump to it.
 */
export const TextField = ({
    label,
    hideLabel = false,
    value,
    onValueChange,
    onBlur,
    onEnter,
    error,
    description,
    placeholder,
    mono = false,
    lines,
    problem,
    className,
    inputClassName,
}: {
    label: string;
    hideLabel?: boolean | "wide";
    value: string;
    onValueChange: (value: string) => void;
    onBlur?: () => void;
    /** Runs when a person presses Enter in a field of one line. */
    onEnter?: () => void;
    error?: string | undefined;
    description?: ReactNode;
    placeholder?: string;
    /** Shows the text as code: a pattern, an id, JSON. */
    mono?: boolean;
    /** Makes the field one of many lines, this many high at first. */
    lines?: number;
    problem?: string;
    className?: string;
    inputClassName?: string;
}) => {
    const blur = onBlur === undefined ? {} : { onBlur };

    const shared = {
        ...blur,
        value,
        placeholder,
        "data-problem": problem,
        className: cn(mono && "font-mono text-sm", inputClassName),
    };

    return (
        <Field
            invalid={error === undefined ? undefined : true}
            className={cn("flex min-w-0 flex-col gap-1", className)}
        >
            <FieldLabel
                className={cn(
                    "text-xs font-medium text-ink-2",
                    hideLabel === true && "sr-only",
                    hideLabel === "wide" && "sm:sr-only"
                )}
            >
                {label}
            </FieldLabel>
            {lines === undefined ? (
                <Input
                    {...shared}
                    onChange={(event) => onValueChange(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" && onEnter !== undefined) {
                            event.preventDefault();
                            onEnter();
                        }
                    }}
                />
            ) : (
                <Textarea
                    {...shared}
                    rows={lines}
                    onChange={(event) => onValueChange(event.target.value)}
                />
            )}
            {description !== undefined && error === undefined && (
                <FieldDescription className="text-xs text-ink-3">
                    {description}
                </FieldDescription>
            )}
            {error !== undefined && (
                <FieldError match className="text-xs text-fault">
                    {error}
                </FieldError>
            )}
        </Field>
    );
};
