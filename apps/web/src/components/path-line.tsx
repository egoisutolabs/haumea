// Owns how the page shows a path of the machine: its short form in the mono style, the whole path as a hint, and
// a button that copies the whole path.
import { CopyButton } from "@/components/copy";
import { Hint } from "@/components/hint";
import { cn } from "@/lib/utils";

/** A path on one line: `short` as text, `path` whole in the hint and for the copy button. */
export const PathLine = ({
    path,
    short = path,
    copyable = false,
    className,
}: {
    path: string;
    /** The short form the host gave, such as `~/.config/haumea/haumea.json`. */
    short?: string | undefined;
    copyable?: boolean;
    className?: string;
}) => (
    <span
        className={cn(
            "flex min-w-0 items-center gap-1 font-mono text-xs text-ink-2",
            className
        )}
    >
        <Hint text={path} className="min-w-0 truncate rounded-sm">
            {short}
        </Hint>
        {copyable && (
            <CopyButton value={path} label={`Copy the path ${path}`} />
        )}
    </span>
);
