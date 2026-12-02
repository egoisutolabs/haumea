// Owns the dashboard's text fields: one line and many lines, over ui-sdk's Input and Textarea.
import { Input as InputPart } from "@ui-sdk/react/input";
import { Textarea as TextareaPart } from "@ui-sdk/react/textarea";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";
import type { StyledProps } from "./props";

const FIELD =
    "w-full min-w-0 rounded-md border border-edge bg-surface px-2.5 text-base text-ink transition-[border-color,box-shadow] placeholder:text-ink-3 hover:border-ink-2 max-sm:min-h-10 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/25 disabled:opacity-50 aria-invalid:border-fault aria-invalid:ring-fault/20";

/** A field of one line. `aria-invalid` turns its border red. */
export const Input = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof InputPart>>) => (
    <InputPart className={cn(FIELD, "h-8", className)} {...props} />
);

/** A field of many lines. */
export const Textarea = ({
    className,
    ...props
}: StyledProps<ComponentProps<typeof TextareaPart>>) => (
    <TextareaPart
        className={cn(FIELD, "min-h-16 py-1.5 leading-relaxed", className)}
        {...props}
    />
);
