// Owns how a raw id shows: the technical name of a record, one level below what a person reads. It is code, and
// it has a button that copies all of it.
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

/** One raw value with a button that copies all of it. */
export const CopyValue = ({
    label,
    value,
}: {
    /** What the value is, for the button's name: "the Ticket id". */
    label: string;
    value: string;
}) => {
    const [copied, setCopied] = useState(false);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch {
            toast.error(
                "The browser did not allow the copy. Select the text and copy it."
            );
        }
    };

    return (
        <span className="flex min-w-0 items-center gap-1">
            <code className="min-w-0 font-mono text-xs break-all text-ink-2">
                {value}
            </code>
            <Button
                size="icon-sm"
                variant="ghost"
                className="size-6"
                aria-label={`Copy ${label}`}
                onClick={() => void copy()}
            >
                {copied ? <Check /> : <Copy />}
            </Button>
        </span>
    );
};
