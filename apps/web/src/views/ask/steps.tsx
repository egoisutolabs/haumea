// Owns the tool calls of a piece of work inside a conversation, over ui-sdk's Timeline: each call one compact
// step that opens to its input and its output. A call that did not answer says why in haumea's own sentence: the
// Policy refused it, a person denied it, its arguments did not fit, or the tool ran and failed.
import {
    Timeline,
    TimelineDescription,
    TimelineItem,
    TimelineMarker,
    TimelineTitle,
} from "@ui-sdk/react/timeline";
import { InlineLink } from "@/components/list-states";
import { Disclosure } from "@/components/ui/disclosure";
import { Code } from "@/components/ui/kbd";
import { type CallStep, type StepState } from "@/lib/api/answers";
import { href } from "@/lib/route";
import { type Tone } from "@/lib/words/tones";
import { cn } from "@/lib/utils";

/** What came of a call, in a word or two. */
export const STEP_WORDS: Record<StepState, string> = {
    running: "runs now",
    waiting: "waits for your approval",
    done: "answered",
    failed: "ran and failed",
    refused: "refused, did not run",
    // Who said no, or that nobody answered, is the sentence under the step: the word does not say it twice.
    denied: "did not run",
    invalid: "arguments did not fit, did not run",
    lapsed: "approval lost, did not run",
    dropped: "did not run",
};

// Red is what went wrong: a tool that failed. A call that haumea did not let run is no fault: it is a hollow ring.
const TONES: Record<StepState, Tone> = {
    running: "live",
    waiting: "act",
    done: "done",
    failed: "fault",
    refused: "quiet",
    denied: "quiet",
    invalid: "quiet",
    lapsed: "fault",
    dropped: "quiet",
};

const MARKS: Record<Tone, string> = {
    act: "bg-signal",
    late: "bg-fault",
    live: "bg-signal",
    done: "bg-ink-2",
    quiet: "border border-ink-3 bg-canvas",
    fault: "bg-fault",
};

/** A raw text of a tool: its arguments or its answer. Always code. */
const Raw = ({ label, text }: { label: string; text: string }) => (
    <div className="min-w-0">
        <div className="pb-1 text-xs text-ink-3">{label}</div>
        <pre className="max-h-60 overflow-auto rounded-md bg-sunken p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-ink">
            {text === "" ? "(empty)" : text}
        </pre>
    </div>
);

const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";

/** One call: its name as code, what came of it, and its input and output one level below. */
const Step = ({ step, quiet = false }: { step: CallStep; quiet?: boolean }) => {
    const tone = TONES[step.state];

    return (
        <TimelineItem
            value={step.id}
            data-state={step.state}
            className="relative grid animate-arrive grid-cols-[0.75rem_minmax(0,1fr)] gap-x-2.5 rounded-sm pb-2 outline-offset-4 last:pb-0"
        >
            <TimelineMarker
                className={cn(
                    "relative mt-[7px] size-2 justify-self-center rounded-full transition-colors duration-(--base)",
                    MARKS[tone]
                )}
            >
                {/* A call that runs now has the ring of what is alive; it stops when the call answers. */}
                {tone === "live" && (
                    <span className="absolute inset-0 animate-pulse-ring rounded-full bg-signal" />
                )}
            </TimelineMarker>
            <span
                aria-hidden="true"
                className="absolute top-5 bottom-0 left-[5.5px] w-px bg-line [[data-slot=timeline-item]:last-child_&]:hidden"
            />
            <div className="min-w-0">
                <TimelineTitle render={<div />} className="min-w-0 text-sm">
                    <Disclosure
                        summaryClassName="py-0 text-ink"
                        summary={
                            <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                                <Code className="shrink-0 font-medium">
                                    {step.tool}
                                </Code>
                                <span
                                    className={cn(
                                        "text-xs",
                                        tone === "fault"
                                            ? "text-fault"
                                            : "text-ink-3"
                                    )}
                                >
                                    {STEP_WORDS[step.state]}
                                </span>
                                {!quiet &&
                                    (step.state === "done" ||
                                        step.state === "failed") &&
                                    step.output !== undefined && (
                                        // What the tool said is its own text: code, as it came. Opened, the
                                        // step shows all of it one time, as its output.
                                        <span
                                            className={cn(
                                                "min-w-0 truncate font-mono text-xs",
                                                step.state === "failed"
                                                    ? "text-fault"
                                                    : "text-ink-2"
                                            )}
                                        >
                                            {firstLine(step.output)}
                                        </span>
                                    )}
                            </span>
                        }
                    >
                        <div className="grid gap-3 pt-2 pb-1 sm:grid-cols-2">
                            <Raw label="Input" text={step.input} />
                            <Raw
                                label={
                                    step.state === "failed"
                                        ? "Output: the tool's error"
                                        : "Output"
                                }
                                text={step.output ?? "No answer yet."}
                            />
                        </div>
                    </Disclosure>
                </TimelineTitle>
                {step.said !== undefined && (
                    <TimelineDescription
                        render={<div />}
                        className="min-w-0 pt-0.5 pl-5 text-sm"
                    >
                        <p className="break-words text-ink-2">
                            {step.said}
                            {step.policy === true && (
                                <>
                                    {" "}
                                    <InlineLink href={href("policy", "tools")}>
                                        Tool permissions
                                    </InlineLink>
                                </>
                            )}
                        </p>
                    </TimelineDescription>
                )}
            </div>
        </TimelineItem>
    );
};

/** The calls of one piece of work, in their order. */
export const Steps = ({
    steps,
    className,
    quiet = [],
}: {
    steps: readonly CallStep[];
    className?: string;
    /** The calls whose answer stands whole in a message under them: their rows name the call, not its answer. */
    quiet?: readonly string[];
}) => (
    <Timeline
        aria-label="Tool calls"
        className={cn(
            "w-full max-w-[min(42rem,100%)] min-w-0 self-start",
            className
        )}
    >
        {steps.map((step) => (
            <Step key={step.id} step={step} quiet={quiet.includes(step.id)} />
        ))}
    </Timeline>
);
