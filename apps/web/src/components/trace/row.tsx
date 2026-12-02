// Owns what one step of a trace says, closed and open, whichever way the trace is laid out: the line (the tool's
// name as code, what came of the call, how long it took) and, opened, the input beside the output, the tool
// permission that decides the call and the Approval that covered it. A name, arguments and a raw answer are
// always code, never Markdown.
import type { ReactNode } from "react";
import { InlineLink } from "@/components/list-states";
import { Prose } from "@/components/markdown";
import { RuleLink } from "@/components/rule-link";
import { State } from "@/components/state";
import { ResultData } from "@/components/trace/result-data";
import {
    type CallStep,
    durationOf,
    firstLine,
    type Step,
    took,
} from "@/components/trace/steps";
import { Code } from "@/components/ui/kbd";
import { type CallApproval } from "@/lib/api";
import { moment } from "@/lib/format";
import { href } from "@/lib/route";
import { type Json } from "@/lib/result-data";
import { stateWord } from "@/lib/words/states";
import { type Tone, stateTone } from "@/lib/words/tones";
import { cn } from "@/lib/utils";

/** What the trace knows of its Ticket beside the steps. */
export interface TraceFacts {
    /** The structured data of the tool results, by call id. */
    resultData: Readonly<Record<string, Json>>;
    /** The request in the person's words, which the page shows above the trace: the trace does not repeat it. */
    request?: string | undefined;
    /** What a person can do about a call with an unknown outcome: the buttons of the page. */
    unknownActions?: ((step: CallStep) => ReactNode) | undefined;
}

/** The tone of a step: of its call's or its Report's state; what the agent read is quiet. */
export const toneOf = (step: Step): Tone => {
    if (step.kind === "call")
        return step.state === "unknown" && step.record?.checked === true
            ? "quiet"
            : stateTone("call", step.state);

    if (step.kind === "report")
        return step.refused === undefined
            ? stateTone("report", step.state ?? "")
            : "quiet";

    return step.kind === "said" ? "done" : "quiet";
};

/** Who sent a message the agent read. */
const sender = (step: Extract<Step, { kind: "read" }>): string => {
    if (step.from === undefined) return "haumea";

    return step.from.name === "" ? `A ${step.from.kind}` : step.from.name;
};

/** The name of a step, for a row header and for a screen reader. */
export const nameOf = (step: Step): string => {
    if (step.kind === "call") return step.name;

    if (step.kind === "report")
        return `Report: ${stateWord("report", step.state ?? "")}`;

    if (step.kind === "said") return "The agent wrote";

    if (step.kind === "brief") return "The instructions the agent got";

    return `${sender(step)} wrote`;
};

/** The closed line of a step: what it is, what came of it, and the first words of it. */
export const StepLine = ({
    step,
    facts,
}: {
    step: Step;
    facts: TraceFacts;
}) => {
    if (step.kind === "call") {
        const failed = step.state === "failed";

        return (
            <span className="flex min-w-0 flex-1 items-baseline gap-x-2.5">
                <Code className="shrink-0 font-medium">{step.name}</Code>
                <span
                    data-slot="call-state"
                    className={cn(
                        "shrink-0 text-xs",
                        failed
                            ? "text-fault"
                            : step.state === "unknown" ||
                                step.state === "waiting"
                              ? "font-medium text-ink"
                              : "text-ink-3"
                    )}
                >
                    {stateWord("call", step.state)}
                    {step.state === "unknown" &&
                        step.record?.checked === true &&
                        ", checked"}
                </span>
                {step.output !== undefined &&
                    (step.state === "done" || failed) && (
                        <span
                            className={cn(
                                "min-w-0 truncate font-mono text-xs",
                                failed ? "text-fault" : "text-ink-2"
                            )}
                        >
                            {firstLine(step.output)}
                        </span>
                    )}
            </span>
        );
    }

    if (step.kind === "report")
        return (
            <span className="flex min-w-0 flex-1 items-baseline gap-x-2.5">
                <span className="shrink-0 text-ink-2">
                    {step.refused === undefined
                        ? "The agent reported"
                        : "The agent tried to report"}
                </span>
                <span className="shrink-0 text-xs text-ink-3">
                    {step.refused === undefined
                        ? stateWord("report", step.state ?? "")
                        : "not taken"}
                </span>
                <span className="min-w-0 truncate text-xs text-ink-2">
                    {firstLine(step.refused ?? step.text)}
                </span>
            </span>
        );

    if (step.kind === "brief")
        return <span className="text-ink-3">{nameOf(step)}</span>;

    if (step.kind === "said")
        return (
            <span className="flex min-w-0 flex-1 items-baseline gap-x-2.5">
                <span className="shrink-0 text-ink-2">{nameOf(step)}</span>
                <span className="min-w-0 truncate text-xs text-ink-2">
                    {firstLine(step.text)}
                </span>
            </span>
        );

    // The request stands at the top of the page in the person's words: the trace names it and does not repeat it.
    const asked =
        facts.request !== undefined &&
        step.text.trim() === facts.request.trim();

    return (
        <span className="flex min-w-0 flex-1 items-baseline gap-x-2.5">
            <span className="shrink-0 text-ink-2">
                {asked
                    ? `${sender(step)} asked for this work`
                    : `${sender(step)}${step.from?.kind === "event" ? " (an event)" : ""}${step.from?.context ? " wrote, for context" : " wrote"}`}
            </span>
            {!asked && (
                <span className="min-w-0 truncate font-mono text-xs text-ink-2">
                    {firstLine(step.text)}
                </span>
            )}
        </span>
    );
};

/** A raw text of a tool: its arguments or its answer. */
const Raw = ({
    label,
    text,
    fault = false,
}: {
    label: string;
    text: string;
    fault?: boolean;
}) => (
    <div className="min-w-0">
        <div className="pb-1 text-xs text-ink-3">{label}</div>
        <pre
            className={cn(
                "max-h-72 overflow-auto rounded-md p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-ink",
                fault ? "bg-fault-soft" : "bg-sunken"
            )}
        >
            {text === "" ? "(empty)" : text}
        </pre>
    </div>
);

/** How an Approval ended, with who answered it and when. */
const approvalLine = (approval: CallApproval): string => {
    const when =
        approval.settledAt === undefined
            ? ""
            : `, ${moment(approval.settledAt)}`;

    const waited =
        approval.askedAt === undefined || approval.settledAt === undefined
            ? ""
            : ` (asked ${took(approval.settledAt - approval.askedAt)} before)`;

    // The dashboard has no sign-in: an answer given there is recorded as given there, with the name the person
    // gave themselves when they gave one. It is never shown as a person haumea knows.
    const who =
        approval.claimed === true
            ? `at the dashboard on this machine${approval.by === undefined ? "" : `, by "${approval.by}" (a name given there, not checked)`}`
            : `by ${approval.by ?? "a person"}${approval.through === undefined ? "" : ` on ${approval.through}`}`;

    if (approval.state === "approve") return `Approved ${who}${when}${waited}.`;

    if (approval.state === "deny") return `Denied ${who}${when}${waited}.`;

    if (approval.state === "expired")
        return `Nobody answered the Approval in time${when}.`;

    if (approval.state === "superseded")
        return "The Approval was lost without an answer: haumea restarted while it waited, or the agent's run ended. The call did not run.";

    return `It waits for an Approval${approval.askedAt === undefined ? "" : `, asked ${moment(approval.askedAt)}`}.`;
};

/** A call, opened: why it did not run when it did not, its input beside its output, and what covered it. */
const CallDetail = ({ step, facts }: { step: CallStep; facts: TraceFacts }) => {
    const { record } = step;

    const data =
        step.id !== undefined && Object.hasOwn(facts.resultData, step.id)
            ? facts.resultData[step.id]
            : undefined;

    const duration = durationOf(record);
    const ran = step.state === "done" || step.state === "failed";

    return (
        <div className="space-y-3">
            {step.state === "unknown" && (
                <div className="space-y-2 border-l-2 border-signal pl-3">
                    <p className="text-sm text-ink">
                        Nobody knows whether this call had its effect: it was
                        cut while it ran, and its answer was lost.{" "}
                        {record?.checked === true
                            ? "A person checked the system since."
                            : `Look in the system that ${step.name} changes before anyone repeats it, then mark it as checked.`}
                    </p>
                    {facts.unknownActions?.(step)}
                </div>
            )}
            {record?.said !== undefined && (
                <p className="text-sm break-words text-ink">
                    {record.said}
                    {record.policy === true && record.rule === undefined && (
                        <>
                            {" "}
                            <InlineLink href={href("policy", "tools")}>
                                Tool permissions
                            </InlineLink>
                        </>
                    )}
                </p>
            )}
            <div className="grid gap-3 @lg:grid-cols-2">
                <Raw label="Input" text={step.input} />
                <Raw
                    label={
                        step.state === "failed"
                            ? "Output: the tool's error"
                            : ran || step.output === undefined
                              ? "Output"
                              : "What haumea answered the agent"
                    }
                    text={step.output ?? "No answer yet."}
                    fault={step.state === "failed"}
                />
            </div>
            {data !== undefined && <ResultData name={step.name} data={data} />}
            {record !== undefined &&
                (record.rule !== undefined ||
                    record.approval !== undefined ||
                    record.startedAt !== undefined) && (
                    <dl
                        data-slot="call-facts"
                        className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm"
                    >
                        {record.rule !== undefined && (
                            <>
                                <dt className="text-ink-3">Permission</dt>
                                <dd className="min-w-0 text-ink-2">
                                    <RuleLink rule={record.rule}>
                                        Tool permission {record.rule.number}
                                    </RuleLink>{" "}
                                    makes <Code>{record.rule.pattern}</Code>{" "}
                                    <Code>{record.rule.tier}</Code>, as the
                                    Policy is now.
                                </dd>
                            </>
                        )}
                        {record.approval !== undefined && (
                            <>
                                <dt className="text-ink-3">Approval</dt>
                                <dd className="min-w-0 text-ink-2">
                                    {approvalLine(record.approval)}
                                </dd>
                            </>
                        )}
                        {record.startedAt !== undefined && (
                            <>
                                <dt className="text-ink-3">Ran</dt>
                                <dd className="min-w-0 text-ink-2 tabular-nums">
                                    {moment(record.startedAt)}
                                    {duration === undefined
                                        ? ", and no end is recorded"
                                        : `, took ${duration}`}
                                </dd>
                            </>
                        )}
                    </dl>
                )}
        </div>
    );
};

/** A step, opened. */
export const StepDetail = ({
    step,
    facts,
}: {
    step: Step;
    facts: TraceFacts;
}) => {
    if (step.kind === "call") return <CallDetail step={step} facts={facts} />;

    if (step.kind === "report")
        return (
            <div className="space-y-2">
                <div className="flex items-baseline gap-3">
                    <State family="report" state={step.state ?? ""} />
                    {step.report !== undefined && (
                        <span className="text-xs text-ink-3">
                            {moment(step.report.at)}
                        </span>
                    )}
                </div>
                <Prose text={step.text} className="text-sm" />
                {step.refused !== undefined && (
                    <p className="text-sm text-ink-2">
                        haumea did not take this Report: {step.refused}
                    </p>
                )}
            </div>
        );

    if (step.kind === "said")
        return <Prose text={step.text} className="text-sm" />;

    // A person's words can be a raw command, and the instructions are the host's own text: both as they are.
    return (
        <pre className="max-h-72 overflow-auto rounded-md bg-sunken p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-ink">
            {step.text}
        </pre>
    );
};
