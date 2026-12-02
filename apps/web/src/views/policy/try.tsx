// Owns "What would happen?": a person gives a sample (a tool call, or an event of a Source) and sees what the
// draft decides and what the applied Policy decides, side by side, with the reason. haumea runs no tool and asks
// no model for it; the answer is its own decision code's.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { TextField } from "@/components/field";
import { ReadFailed } from "@/components/list-states";
import { Section } from "@/components/page";
import { Pick } from "@/components/pick";
import { State } from "@/components/state";
import { Code } from "@/components/ui/kbd";
import { Select } from "@/components/ui/select";
import type { PolicyConfig } from "@/lib/api";
import {
    type Sample,
    type Verdict,
    policyApi,
    unreadable,
} from "@/lib/api/policy-review";
import { sampleOf } from "@/lib/policy";
import { cn } from "@/lib/utils";
import { Sentence } from "@/views/policy/shared";

/** What one Policy decides, with the reason and what was tried on the way. */
const Answer = ({
    title,
    verdict,
    differs,
}: {
    title: string;
    verdict: Verdict;
    /** The other Policy decides otherwise. */
    differs: boolean;
}) => (
    <div
        role="group"
        aria-label={title}
        className={cn(
            "min-w-0 flex-1 basis-64 space-y-1.5 border-l-2 py-0.5 pl-3",
            differs ? "border-signal" : "border-line"
        )}
    >
        <div className="text-xs font-medium text-ink-3">{title}</div>
        <State
            tone={verdict.passes ? "done" : "quiet"}
            className="text-lg font-medium"
        >
            {verdict.answer}
        </State>
        <p className="text-sm break-words text-ink-2">
            <Sentence text={verdict.said} />
        </p>
        {verdict.steps.length > 0 && (
            <ul className="space-y-1 text-xs break-words text-ink-3">
                {verdict.steps.map((step) => (
                    <li key={step}>
                        <Sentence text={step} />
                    </li>
                ))}
            </ul>
        )}
    </div>
);

/** The two answers for a sample, or what stands in for them. */
const Answers = ({
    policy,
    revision,
    dirty,
    sample,
}: {
    policy: PolicyConfig;
    revision: number;
    dirty: boolean;
    /** Absent while the sample is not complete. */
    sample: Sample | undefined;
}) => {
    const answer = useQuery({
        queryKey: [
            "policy",
            "try",
            revision,
            JSON.stringify(policy),
            JSON.stringify(sample),
        ],
        queryFn: () =>
            sample === undefined
                ? Promise.reject(new Error("no sample"))
                : policyApi.try(policy, sample),
        enabled: sample !== undefined,
    });

    if (sample === undefined) return null;

    if (answer.isError)
        return <ReadFailed what="the answer for this sample" query={answer} />;

    if (answer.data === undefined)
        return <p className="text-sm text-ink-3">Checking…</p>;

    if (unreadable(answer.data))
        return (
            <State tone="fault" className="whitespace-normal">
                {answer.data.invalid}
            </State>
        );

    const { draft, applied, same } = answer.data;

    return (
        <div aria-live="polite" className="space-y-2">
            {!dirty ? (
                <div className="flex">
                    <Answer
                        title={`With what applies now (revision ${revision})`}
                        verdict={applied}
                        differs={false}
                    />
                </div>
            ) : (
                <>
                    <State tone={same ? "quiet" : "act"}>
                        {same
                            ? "Your draft changes nothing for this sample."
                            : "Your draft decides this differently."}
                    </State>
                    <div className="flex flex-wrap gap-x-6 gap-y-4">
                        <Answer
                            title="With your draft"
                            verdict={draft}
                            differs={!same}
                        />
                        <Answer
                            title={`With what applies now (revision ${revision})`}
                            verdict={applied}
                            differs={false}
                        />
                    </div>
                </>
            )}
            <p className="text-xs text-ink-3">
                Nothing ran: haumea only asked its rules.
            </p>
        </div>
    );
};

interface TryProps {
    policy: PolicyConfig;
    revision: number;
    dirty: boolean;
}

/** Tries one tool call against the tool rules. */
export const TryCall = ({
    policy,
    revision,
    dirty,
    known,
}: TryProps & { known: readonly string[] }) => {
    const [tool, setTool] = useState("");
    const [text, setText] = useState("");
    const args = sampleOf(text);

    return (
        <Section title="What would happen?" aside="try a call, nothing runs">
            <p className="text-sm text-ink-2">
                Pick a tool and give the arguments an agent would send. You see
                which rule decides the call.
            </p>
            <div className="flex flex-wrap items-start gap-3 pt-1">
                <Pick
                    label="Tool"
                    value={tool}
                    onValueChange={setTool}
                    options={known}
                    placeholder="find a connected tool"
                    empty="No connected tool has this name. Press Enter to try the name as typed."
                    className="w-64 max-w-full"
                />
                <TextField
                    label="Arguments, as JSON"
                    value={text}
                    onValueChange={setText}
                    error={
                        args === "invalid"
                            ? 'Write the arguments as a JSON object, such as {"job": "web-staging"}.'
                            : undefined
                    }
                    placeholder='{} (or {"job": "web-staging"})'
                    mono
                    className="min-w-0 flex-1 basis-64"
                />
            </div>
            <div className="pt-2">
                <Answers
                    policy={policy}
                    revision={revision}
                    dirty={dirty}
                    sample={
                        tool.trim() === "" || args === "invalid"
                            ? undefined
                            : { call: { tool: tool.trim(), args } }
                    }
                />
            </div>
        </Section>
    );
};

const EVENT_START = '{"sender": "", "person": true, "addressed": true}';

/** Tries one event of a Source against the people, the places and the work rules. */
export const TryEvent = ({
    policy,
    revision,
    dirty,
    sources,
}: TryProps & { sources: readonly string[] }) => {
    const [source, setSource] = useState(sources[0] ?? "");
    const [text, setText] = useState("");
    const event = sampleOf(text);

    return (
        <Section title="What would happen?" aside="try a message, nothing runs">
            <p className="text-sm text-ink-2">
                Describe a message or an event of a Source. You see whether
                haumea would take it as a request, judge it against the work
                rules, or ignore it, and why.
            </p>
            <div className="flex flex-wrap items-start gap-3 pt-1">
                <div className="flex flex-col gap-1">
                    <span className="text-xs font-medium text-ink-2">
                        Source
                    </span>
                    <Select
                        aria-label="Source of the sample"
                        value={source}
                        onValueChange={setSource}
                        options={sources.map((id) => ({
                            value: id,
                            label: id,
                        }))}
                        className="w-40"
                    />
                </div>
                <TextField
                    label="The message or event, as JSON"
                    value={text}
                    onValueChange={setText}
                    error={
                        event === "invalid"
                            ? `Write the event as a JSON object, such as ${EVENT_START}.`
                            : undefined
                    }
                    description={
                        <>
                            <Code>sender</Code> (the id; none is an alert
                            without a sender), <Code>person</Code>,{" "}
                            <Code>addressed</Code> (it mentions haumea),{" "}
                            <Code>row</Code> (the place), <Code>signal</Code>{" "}
                            (failing or recovered), <Code>meta</Code>,{" "}
                            <Code>openWork</Code> (a follow-up).
                        </>
                    }
                    placeholder={EVENT_START}
                    lines={2}
                    mono
                    className="min-w-0 flex-1 basis-72"
                />
            </div>
            <div className="pt-2">
                <Answers
                    policy={policy}
                    revision={revision}
                    dirty={dirty}
                    sample={
                        source === "" ||
                        text.trim() === "" ||
                        event === "invalid"
                            ? undefined
                            : { event: { ...event, source } }
                    }
                />
            </div>
        </Section>
    );
};
