// Owns the trace of a piece of work: what the agent read, called, reported and wrote, in order, as one view.
// Calls that carry a start and an end are laid out as a waterfall on one time axis; calls without times fall
// back to rows on a line. The open step lives in the address (`?step=<call id>`), so a link to a call opens it,
// and a piece of evidence that cites a call leads to its row.
import { useEffect, useRef } from "react";
import { type TraceFacts } from "@/components/trace/row";
import { spansOf, type Step } from "@/components/trace/steps";
import { TraceTimeline } from "@/components/trace/timeline";
import { TraceWaterfall } from "@/components/trace/waterfall";
import { useUrlState } from "@/lib/route";

/** The key of the address that names the open step. */
export const STEP = "step";

/**
 * The trace of `steps` (`stepsOf`). `facts` is what the rows need of the Ticket beside the steps.
 */
export const Trace = ({
    steps,
    facts,
}: {
    steps: readonly Step[];
    facts: TraceFacts;
}) => {
    const [open, setOpen] = useUrlState(STEP, "", true);
    const frame = useRef<HTMLDivElement>(null);
    const spans = spansOf(steps);
    const present = steps.some((step) => step.key === open);

    // A step that the address names, by a link of the evidence or a copied link, comes into sight.
    useEffect(() => {
        if (!present) return;

        frame.current
            ?.querySelector(`[data-step="${CSS.escape(open)}"]`)
            ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    }, [open, present]);

    return (
        <div ref={frame} data-slot="trace" className="@container min-w-0">
            {spans === undefined ? (
                <TraceTimeline
                    steps={steps}
                    facts={facts}
                    open={open}
                    onOpen={setOpen}
                />
            ) : (
                <TraceWaterfall
                    steps={steps}
                    spans={spans}
                    facts={facts}
                    open={open}
                    onOpen={setOpen}
                />
            )}
        </div>
    );
};
