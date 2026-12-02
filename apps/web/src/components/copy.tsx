// Owns the button that copies a value a person takes elsewhere: a path, an address, a command, an example call.
// It says in place that the copy worked, and in a notice when the browser refused it.
import { Check, Copy } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

/** Copies `value` to the clipboard. Answers whether the browser allowed it; a refusal is said in a notice. */
export const copyText = async (value: string): Promise<boolean> => {
    try {
        await navigator.clipboard.writeText(value);

        return true;
    } catch {
        toast.error(
            "The browser did not allow the copy. Select the text and copy it."
        );

        return false;
    }
};

/**
 * A button that copies `value`. `label` is its accessible name: "Copy the address of ci". With children it is a
 * button with words; without, one icon.
 */
export const CopyButton = ({
    value,
    label,
    children,
    className,
}: {
    value: string;
    label: string;
    children?: ReactNode;
    className?: string;
}) => {
    const [copied, setCopied] = useState(false);

    const copy = async () => {
        if (!(await copyText(value))) return;

        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <Button
            size={children === undefined ? "icon-sm" : "sm"}
            variant={children === undefined ? "ghost" : "secondary"}
            aria-label={label}
            data-copied={copied ? "" : undefined}
            className={cn(children === undefined && "size-6", className)}
            onClick={() => void copy()}
        >
            {copied ? <Check /> : <Copy />}
            {children !== undefined && (copied ? "Copied" : children)}
        </Button>
    );
};

/** A block of code a person copies whole: a command, an example call. It scrolls sideways inside itself. */
export const CopyBlock = ({
    value,
    label,
    className,
}: {
    value: string;
    /** The button's name: "Copy the example call of builds_echo". */
    label: string;
    className?: string;
}) => (
    <div
        className={cn(
            "flex min-w-0 items-start gap-1 rounded-sm bg-sunken py-1 pr-1 pl-2.5",
            className
        )}
    >
        <pre className="min-w-0 flex-1 overflow-x-auto py-1 font-mono text-xs leading-relaxed text-ink">
            {value}
        </pre>
        <CopyButton value={value} label={label} />
    </div>
);
