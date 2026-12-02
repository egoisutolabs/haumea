// Owns the story of a piece of work in one line: asked, judged, called, waited for a person, result. It is the
// gate haumea is about, drawn: who asked, what the Policy said, what ran, who approved, how it ended. Each stop
// is a mark and a word; the stop that needs a person or went wrong reads so at a glance; a stop that names a
// span leads to it in the trace.
import { Fragment } from "react";
import { Dot } from "@/components/state";
import { type Stop } from "@/lib/api";
import { clock } from "@/lib/format";
import { cn } from "@/lib/utils";
import { stateWord } from "@/lib/words/states";

/** The word of a stop as a person reads it: the end of the work in the words of every list. */
const wordOf = (stop: Stop): string =>
    stop.id === "result" ? stateWord("ended", stop.word) : stop.word;

/** The detail of a stop: who ended the work in a person's words. */
const detailOf = (stop: Stop): string | undefined =>
    stop.detail?.replace(
        /^by the (executor|person|policy)$/,
        (_all: string, by: string) => `by ${stateWord("endedBy", by)}`
    );

/** The stops of a story, joined by a line. `hrefOf` is the address of a stop's span in the trace. */
export const Story = ({
    stops,
    hrefOf,
    className,
}: {
    stops: readonly Stop[];
    hrefOf?: (span: string) => string | undefined;
    className?: string;
}) => (
    <ol
        aria-label="The story of this work"
        className={cn(
            "flex min-w-0 flex-wrap items-start gap-x-2 gap-y-2 text-sm",
            className
        )}
    >
        {stops.map((stop, index) => {
            const to =
                stop.span === undefined ? undefined : hrefOf?.(stop.span);

            const body = (
                <>
                    <span className="flex items-center gap-1.5 whitespace-nowrap">
                        <Dot tone={stop.tone} />
                        <span
                            className={cn(
                                "font-medium",
                                stop.tone === "fault" && "text-fault"
                            )}
                        >
                            {wordOf(stop)}
                        </span>
                    </span>
                    <span className="block pl-4 text-xs whitespace-nowrap text-ink-3">
                        {[
                            detailOf(stop),
                            stop.at === undefined ? undefined : clock(stop.at),
                        ]
                            .filter((part) => part !== undefined && part !== "")
                            .join(" · ") || " "}
                    </span>
                </>
            );

            return (
                <Fragment key={stop.id}>
                    {index > 0 && (
                        <li
                            aria-hidden="true"
                            className="mt-[0.6rem] h-px w-5 shrink-0 bg-line-strong"
                        />
                    )}
                    <li data-stop={stop.id} data-tone={stop.tone}>
                        {to === undefined ? (
                            body
                        ) : (
                            <a
                                href={to}
                                className="block rounded-sm decoration-line-strong underline-offset-4 hover:underline"
                            >
                                {body}
                            </a>
                        )}
                    </li>
                </Fragment>
            );
        })}
    </ol>
);
