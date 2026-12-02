// Owns the section for what haumea may start by itself: the accept mode as one choice of three, and the work
// rules, each a row that opens its fields under it.
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { ChevronRight, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { TextField } from "@/components/field";
import { EmptyLine } from "@/components/list-states";
import { Section } from "@/components/page";
import { Toggle } from "@/components/toggle";
import { Button } from "@/components/ui/button";
import { Code } from "@/components/ui/kbd";
import type { Rule } from "@/lib/api";
import { ruleIdProblem, whenOf, whenText } from "@/lib/policy";
import { useUrlState } from "@/lib/route";
import { cn } from "@/lib/utils";
import { useFieldError, useTypedProblem } from "@/views/policy/problems";
import type { PartProps } from "@/views/policy/shared";

/** The accept mode: three choices, each with what haumea then does. */
export const ModePart = ({ policy, change, review }: PartProps) => (
    <Section
        title="Work nobody asked for"
        aside={
            <span title="mode in the Policy file">
                what haumea starts by itself
            </span>
        }
    >
        <RadioGroup
            aria-label="Accept mode"
            value={policy.mode}
            onValueChange={(mode) => {
                if (mode !== null) change({ ...policy, mode });
            }}
        >
            {review.terms.modes.map((term) => (
                <label
                    key={term.mode}
                    className="relative flex cursor-pointer items-start gap-3 border-b border-line px-2 py-3 transition-colors last:border-0 hover:bg-hover has-data-checked:bg-hover"
                >
                    <Radio
                        value={term.mode}
                        className="peer mt-1 flex size-4 shrink-0 items-center justify-center rounded-full border border-line-strong bg-surface transition-colors data-checked:border-signal"
                    >
                        <RadioIndicator className="size-2 rounded-full bg-signal transition-[scale] duration-(--fast) data-starting-style:scale-0" />
                    </Radio>
                    <span
                        aria-hidden="true"
                        className="absolute inset-y-0 left-0 hidden w-0.5 bg-signal peer-data-checked:block"
                    />
                    <span className="min-w-0">
                        <span className="flex flex-wrap items-baseline gap-x-2 text-lg font-medium">
                            {term.name}
                            <Code className="font-normal">{term.mode}</Code>
                        </span>
                        <span className="block text-base text-ink-2">
                            {term.does}
                        </span>
                    </span>
                </label>
            ))}
        </RadioGroup>
    </Section>
);

/** What a closed rule says of itself in one line. */
const summaryOf = (rule: Rule): string =>
    [
        rule.when === undefined
            ? "For any event the model finds fitting"
            : `Only events with ${whenText(rule.when)}`,
        rule.tools === undefined || rule.tools.length === 0
            ? "asks a person before each write"
            : `runs ${rule.tools.join(", ")} without asking`,
    ].join("; ");

/** The fields of one work rule. */
const RuleFields = ({
    rule,
    onChange,
}: {
    rule: Rule;
    onChange: (rule: Rule) => void;
}) => {
    const [when, setWhen] = useState(whenText(rule.when));
    const [tools, setTools] = useState((rule.tools ?? []).join(", "));
    const whenKey = `work:${rule.id}:when`;
    const invalid = whenOf(when) === "invalid";

    // The text on the page is not the condition a save would hold: applying waits until the text is right.
    useTypedProblem(
        whenKey,
        invalid
            ? {
                  key: whenKey,
                  section: "work",
                  message: `Work rule ${rule.id}: the condition is not a JSON object.`,
              }
            : undefined
    );

    return (
        <div className="grid gap-3 pt-1 pb-4 pl-12 max-sm:pl-0">
            <TextField
                label="Name"
                value={rule.name}
                onValueChange={(name) => onChange({ ...rule, name })}
                error={useFieldError(`work:${rule.id}:name`)}
                problem={`work:${rule.id}:name`}
                className="max-w-sm"
            />
            <TextField
                label="What the agent does for this work"
                value={rule.instruction}
                onValueChange={(instruction) =>
                    onChange({ ...rule, instruction })
                }
                error={useFieldError(`work:${rule.id}:instruction`)}
                problem={`work:${rule.id}:instruction`}
                placeholder="Which events this is for, and what to do about them, in plain words"
                lines={3}
            />
            <TextField
                label="Only for events with"
                value={when}
                onValueChange={(text) => {
                    setWhen(text);

                    const parsed = whenOf(text);

                    if (parsed === "invalid") return;

                    const { when: _old, ...rest } = rule;

                    onChange(
                        parsed === undefined ? rest : { ...rest, when: parsed }
                    );
                }}
                error={
                    invalid
                        ? `Not applied: this is not a JSON object. The rule keeps ${rule.when === undefined ? "no condition" : whenText(rule.when)} until it is.`
                        : undefined
                }
                problem={whenKey}
                description={
                    <>
                        Empty: the model alone decides which events fit. Or JSON
                        with <Code>source</Code>, <Code>row</Code>,{" "}
                        <Code>signal</Code>, <Code>meta</Code>.
                    </>
                }
                placeholder='{"source":"alerts","signal":"failing"}'
                mono
            />
            <TextField
                label="Tools this work runs without asking a person"
                value={tools}
                onValueChange={(text) => {
                    setTools(text);

                    const names = text
                        .split(",")
                        .map((name) => name.trim())
                        .filter((name) => name !== "");

                    const { tools: _old, ...rest } = rule;

                    onChange(
                        names.length === 0 ? rest : { ...rest, tools: names }
                    );
                }}
                description={
                    <>
                        Empty: it asks before each write. Names or patterns with
                        commas between; only a tool whose tier is{" "}
                        <Code>auto</Code> runs without a question.
                    </>
                }
                placeholder="jira_create_issue, records_add_*"
                mono
            />
        </div>
    );
};

/** One work rule: on or off, its name, and its fields when it is open. */
const RuleRow = ({
    rule,
    open,
    onOpen,
    onChange,
    onRemove,
}: {
    rule: Rule;
    open: boolean;
    onOpen: (open: boolean) => void;
    onChange: (rule: Rule) => void;
    onRemove: () => void;
}) => {
    // A rule with a field in error stays open: the error is on the page for as long as it stops the save.
    const troubled =
        [
            useFieldError(`work:${rule.id}:name`),
            useFieldError(`work:${rule.id}:instruction`),
            useFieldError(`work:${rule.id}:when`),
        ].find((error) => error !== undefined) !== undefined;

    const shown = open || troubled;

    return (
        <li className="animate-arrive border-b border-line last:border-0">
            <div className="flex items-start gap-3 px-2 py-2.5">
                <Toggle
                    aria-label={`Work rule ${rule.id} on`}
                    checked={rule.enabled}
                    onCheckedChange={(enabled) =>
                        onChange({ ...rule, enabled })
                    }
                    className="mt-0.5"
                />
                <button
                    type="button"
                    aria-expanded={shown}
                    onClick={() => onOpen(!shown)}
                    className="group min-w-0 flex-1 rounded-sm text-left"
                >
                    <span className="flex flex-wrap items-baseline gap-x-2">
                        <span
                            className={cn(
                                "text-base font-medium",
                                !rule.enabled && "text-ink-2"
                            )}
                        >
                            {rule.name === "" ? "(no name)" : rule.name}
                        </span>
                        <Code>{rule.id}</Code>
                        <span className="text-xs text-ink-3">
                            {rule.enabled ? "on" : "off"}
                        </span>
                    </span>
                    <span className="flex items-center gap-1 text-sm text-ink-2">
                        <ChevronRight
                            aria-hidden="true"
                            className={cn(
                                "size-3.5 shrink-0 text-ink-3 transition-[rotate] duration-(--fast)",
                                shown && "rotate-90"
                            )}
                        />
                        <span className={cn("min-w-0", !shown && "truncate")}>
                            {summaryOf(rule)}
                        </span>
                    </span>
                </button>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    onClick={onRemove}
                    aria-label={`Remove the work rule ${rule.id}`}
                >
                    <Trash2 />
                </Button>
            </div>
            {shown && <RuleFields rule={rule} onChange={onChange} />}
        </li>
    );
};

/** The work rules: the kinds of work haumea may start by itself. */
export const RulesPart = ({ policy, change }: PartProps) => {
    const [id, setId] = useState("");
    const [open, setOpen] = useUrlState("rule");
    const problem = id === "" ? undefined : ruleIdProblem(id, policy.rules);

    const add = () => {
        if (id === "" || problem !== undefined) return;

        change({
            ...policy,
            rules: [
                ...policy.rules,
                { id, name: id, enabled: false, instruction: "" },
            ],
        });
        setOpen(id);
        setId("");
    };

    return (
        <Section
            title="Work rules"
            aside={
                policy.rules.length === 0
                    ? "none"
                    : `${policy.rules.filter((rule) => rule.enabled).length} of ${policy.rules.length} on`
            }
        >
            <p className="text-sm text-ink-2">
                The kinds of work haumea may start when an event comes in and
                nobody asked. A rule that is off starts nothing.
            </p>
            {policy.rules.length === 0 && (
                <EmptyLine>
                    No work rule yet: haumea starts work only on a person's
                    request. Add one below, such as a rule for failed builds.
                </EmptyLine>
            )}
            <ul aria-label="Work rules" className="empty:hidden">
                {policy.rules.map((rule) => (
                    <RuleRow
                        key={rule.id}
                        rule={rule}
                        open={open === rule.id}
                        onOpen={(next) => setOpen(next ? rule.id : "")}
                        onChange={(next) =>
                            change({
                                ...policy,
                                rules: policy.rules.map((entry) =>
                                    entry.id === rule.id ? next : entry
                                ),
                            })
                        }
                        onRemove={() =>
                            change({
                                ...policy,
                                rules: policy.rules.filter(
                                    (entry) => entry.id !== rule.id
                                ),
                            })
                        }
                    />
                ))}
            </ul>
            <div className="flex flex-wrap items-start gap-2 pt-2">
                <TextField
                    label="Id of a new work rule"
                    hideLabel
                    value={id}
                    onValueChange={setId}
                    onEnter={add}
                    error={problem}
                    placeholder="id, such as failed-build"
                    mono
                    className="w-72 max-w-full"
                />
                <Button
                    disabled={id === "" || problem !== undefined}
                    onClick={add}
                >
                    <Plus /> Add a work rule
                </Button>
            </div>
        </Section>
    );
};
