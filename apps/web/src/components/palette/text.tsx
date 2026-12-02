// Owns how a result of the palette shows its name and its place: the letters the search matched are marked
// (ui-sdk's `CommandItemText`, over its text matching), and a quiet breadcrumb says where the result is.
import { CommandItemText } from "@ui-sdk/react/command";
import { cn } from "@/lib/utils";

/**
 * The label of the command it stands in, with what the search matched marked. `code` shows it as a name of the
 * system: a tool, a plugin, a Source.
 */
export const PaletteText = ({
    code = false,
    className,
}: {
    code?: boolean;
    className?: string;
}) => (
    <CommandItemText
        className={cn(
            "min-w-0 truncate",
            code && "font-mono text-[0.93em]",
            className
        )}
    >
        {(text) =>
            text.segments.map((segment, index) =>
                segment.match ? (
                    <mark
                        key={index}
                        className="rounded-[2px] bg-signal-soft text-ink"
                    >
                        {segment.text}
                    </mark>
                ) : (
                    segment.text
                )
            )
        }
    </CommandItemText>
);

/** Where a result is, as the steps to it: `Settings › Tools`. */
export const Crumb = ({ steps }: { steps: readonly string[] }) => (
    <span
        data-slot="crumb"
        className="ml-auto shrink-0 pl-3 text-xs whitespace-nowrap text-ink-3"
    >
        {steps.join(" › ")}
    </span>
);
