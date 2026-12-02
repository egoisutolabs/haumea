// The evidence of a result as numbered references, as the posted result lists them. A reference opens the raw result
// of its call, with the quoted words marked, so a person checks the fact against what the tool gave; its number
// leads to the call in the trace.
import type { CitedSource, Evidence } from "@/lib/api";
import { Disclosure } from "@/components/ui/disclosure";
import { Code } from "@/components/ui/kbd";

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
        <pre className="max-h-72 overflow-auto rounded-md bg-sunken p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink">
            {parts === undefined ? (
                source.text
            ) : (
                <>
                    {parts.before}
                    <mark className="rounded-sm bg-signal-soft px-0.5 text-ink">
                        {parts.quote}
                    </mark>
                    {parts.after}
                </>
            )}
        </pre>
    );
};

/** What one reference says: the claim, the call it rests on, and the words of the result that show it. */
const Claim = ({
    entry,
    source,
}: {
    entry: Evidence;
    source?: CitedSource | undefined;
}) => {
    const tool = entry.tool ?? source?.tool;
    const args = entry.args ?? source?.args;

    return (
        <span className="flex min-w-0 flex-1 gap-2 text-left">
            <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-ink">{entry.claim}</span>
                {tool !== undefined && (
                    <span className="block">
                        <Code>
                            {tool}
                            {args !== undefined && args !== "{}" && ` ${args}`}
                        </Code>
                    </span>
                )}
                {entry.quote !== undefined && (
                    <span className="block border-l-2 border-line-strong pl-2 font-mono text-xs break-words text-ink-2">
                        {entry.quote}
                    </span>
                )}
                {entry.quote === undefined && (
                    <span className="block text-ink-2">
                        No quote: the host did not check this claim against the
                        result.
                    </span>
                )}
            </span>
        </span>
    );
};

/** The number of a reference: a link to its call in the trace when the trace has the call. */
const RefNumber = ({
    number,
    to,
}: {
    number: number;
    to: string | undefined;
}) =>
    to === undefined ? (
        <span className="shrink-0 px-1 font-mono text-xs text-ink-3 tabular-nums">
            [{number}]
        </span>
    ) : (
        <a
            href={to}
            aria-label={`Evidence ${number}: show the call in the trace`}
            className="shrink-0 rounded-sm px-1 font-mono text-xs text-ink tabular-nums underline decoration-line-strong underline-offset-4 transition-colors hover:bg-hover hover:decoration-ink"
        >
            [{number}]
        </a>
    );

/**
 * The evidence of one Report. `callHref` answers the address of a call's row in the trace, or nothing when the
 * trace does not show the call.
 */
export const References = ({
    evidence,
    sources,
    callHref = () => undefined,
}: {
    evidence: Evidence[];
    sources: Record<string, CitedSource>;
    callHref?: (callId: string) => string | undefined;
}) => (
    <div className="space-y-1 text-sm">
        <p className="text-xs text-ink-3">Evidence</p>
        <ol className="space-y-1">
            {evidence.map((entry, index) => {
                const source = sources[entry.callId];
                const claim = <Claim entry={entry} source={source} />;

                return (
                    <li
                        key={`${entry.callId}:${index}`}
                        className="flex min-w-0 items-start gap-1"
                    >
                        <span className="pt-1">
                            <RefNumber
                                number={index + 1}
                                to={callHref(entry.callId)}
                            />
                        </span>
                        {source === undefined ? (
                            <div className="flex min-w-0 flex-1 py-1">
                                {claim}
                            </div>
                        ) : (
                            <Disclosure
                                className="flex-1"
                                summary={claim}
                                summaryClassName="items-start [&>svg]:mt-1"
                            >
                                <div className="space-y-1 pt-1 pl-5">
                                    <p className="text-xs text-ink-3">
                                        The whole result of the call
                                        {source.failed && " (the call failed)"}:
                                    </p>
                                    <Raw source={source} quote={entry.quote} />
                                </div>
                            </Disclosure>
                        )}
                    </li>
                );
            })}
        </ol>
    </div>
);
