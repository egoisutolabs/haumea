// The evidence of a result as numbered references, as the posted result lists them. A reference opens the raw result
// of its call, with the quoted words marked, so a person checks the fact against what the tool gave.
import { ChevronRight } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState } from "react";
import type { CitedSource, Evidence } from "@/lib/api";
import { cn } from "@/lib/utils";

/** The raw result in three parts around the quote, when it holds the quote as it is written. */
const around = (text: string, quote: string | undefined) => {
    const at = quote === undefined || quote === "" ? -1 : text.indexOf(quote);

    return at < 0 || quote === undefined
        ? undefined
        : {
              before: text.slice(0, at),
              quote,
              after: text.slice(at + quote.length),
          };
};

const Raw = ({ source, quote }: { source: CitedSource; quote?: string }) => {
    const parts = around(source.text, quote);

    return (
        <pre className="max-h-72 overflow-auto rounded-md bg-muted p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground">
            {parts === undefined ? (
                source.text
            ) : (
                <>
                    {parts.before}
                    <mark className="rounded-sm bg-amber-300/70 px-0.5 text-foreground dark:bg-amber-400/40">
                        {parts.quote}
                    </mark>
                    {parts.after}
                </>
            )}
        </pre>
    );
};

const Reference = ({
    entry,
    number,
    source,
}: {
    entry: Evidence;
    number: number;
    source?: CitedSource;
}) => {
    const [open, setOpen] = useState(false);
    const tool = entry.tool ?? source?.tool;
    const args = entry.args ?? source?.args;

    return (
        <li>
            <button
                type="button"
                disabled={source === undefined}
                onClick={() => setOpen((shown) => !shown)}
                aria-expanded={open}
                className={cn(
                    "flex w-full gap-2 rounded-md px-1.5 py-1 text-left",
                    source !== undefined && "hover:bg-muted/60"
                )}
            >
                <span className="shrink-0 font-mono text-foreground tabular-nums">
                    [{number}]
                </span>
                <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="block text-foreground">{entry.claim}</span>
                    {tool !== undefined && (
                        <span className="block font-mono text-[11px] break-all">
                            {tool}
                            {args !== undefined && args !== "{}" && ` ${args}`}
                        </span>
                    )}
                    {entry.quote !== undefined && (
                        <span className="block border-l-2 pl-2 font-mono text-[11px] break-words">
                            {entry.quote}
                        </span>
                    )}
                    {entry.quote === undefined && (
                        <span className="block text-amber-600 dark:text-amber-400">
                            No quote: the host did not check this claim against
                            the result.
                        </span>
                    )}
                </span>
                {source !== undefined && (
                    <ChevronRight
                        className={cn(
                            "mt-0.5 size-3.5 shrink-0 transition-transform",
                            open && "rotate-90"
                        )}
                    />
                )}
            </button>
            <AnimatePresence initial={false}>
                {open && source !== undefined && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18 }}
                        className="overflow-hidden pl-7"
                    >
                        <p className="py-1 text-[11px]">
                            The whole result of the call
                            {source.failed && " (the call failed)"}:
                        </p>
                        <Raw source={source} quote={entry.quote} />
                    </motion.div>
                )}
            </AnimatePresence>
        </li>
    );
};

export const References = ({
    evidence,
    sources,
}: {
    evidence: Evidence[];
    sources: Record<string, CitedSource>;
}) => (
    <div className="mt-3 border-t pt-2 text-xs text-muted-foreground">
        <p className="px-1.5 pb-1 font-medium text-foreground">Evidence</p>
        <ol className="space-y-0.5">
            {evidence.map((entry, index) => (
                <Reference
                    key={`${entry.callId}:${index}`}
                    entry={entry}
                    number={index + 1}
                    source={sources[entry.callId]}
                />
            ))}
        </ol>
    </div>
);
