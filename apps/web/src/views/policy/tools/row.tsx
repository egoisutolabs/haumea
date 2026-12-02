// Owns one tool rule of the ordered list: its place with the handle that moves it, the tool pattern, the argument
// conditions, the tier as one choice of four with its plain name beside it, the connected tools it matches, and
// the warnings of a rule that matches nothing or never applies.
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from "lucide-react";
import { type ComponentProps, useState } from "react";
import { TextField } from "@/components/field";
import { Hint } from "@/components/hint";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Code } from "@/components/ui/kbd";
import { Segmented } from "@/components/ui/tabs";
import type { ToolRule } from "@/lib/api";
import type { PolicyTerms, RuleCoverage } from "@/lib/api/policy-review";
import { argsOf, argsText, patternProblem, toolKey } from "@/lib/policy";
import { cn } from "@/lib/utils";
import { tierHint, tierWords } from "@/lib/words/tiers";
import { useFieldError, useTypedProblem } from "@/views/policy/problems";
import { count } from "@/views/policy/shared";

/** The connected tools a rule matches: how many, with the names behind the count. */
const Matches = ({
    coverage,
    className,
}: {
    /** Absent while the review of this draft is on its way. */
    coverage: RuleCoverage | undefined;
    className?: string;
}) => {
    if (coverage === undefined)
        return (
            <span className={cn("text-xs text-ink-3", className)}>
                checking…
            </span>
        );

    if (!coverage.counted)
        return (
            <Hint
                text="A rule for messages to people outside the work, or for lessons: these are no tools of a server."
                className={cn("text-xs text-ink-3", className)}
            >
                not a tool
            </Hint>
        );

    if (coverage.matches.length === 0)
        return (
            <span className={cn("text-xs text-ink-3", className)}>
                matches no tool
            </span>
        );

    return (
        <Hint
            text={coverage.matches.join(", ")}
            className={cn(
                "text-xs text-ink-2 underline decoration-line-strong decoration-dotted underline-offset-4",
                className
            )}
        >
            matches {count(coverage.matches.length, "tool")}
        </Hint>
    );
};

/** The conditions on a call's arguments. A text with a mistake is not applied: the rule keeps what it had. */
const Conditions = ({
    rule,
    index,
    onChange,
}: {
    rule: ToolRule;
    index: number;
    onChange: (rule: ToolRule) => void;
}) => {
    const held = argsText(rule.args);
    const [text, setText] = useState(held);
    const invalid = argsOf(text) === "invalid";
    const key = toolKey(index, "args");

    // The text on the page is not what a save would hold: applying waits until the text is right.
    useTypedProblem(
        key,
        invalid
            ? {
                  key,
                  section: "tools",
                  message: `Tool rule ${index + 1}: the argument conditions are not name=pattern parts.`,
              }
            : undefined
    );

    return (
        <TextField
            label="Only when the arguments match"
            hideLabel="wide"
            value={text}
            onValueChange={(next) => {
                setText(next);

                const args = argsOf(next);

                if (args === "invalid") return;

                const { args: _old, ...rest } = rule;

                onChange(args === undefined ? rest : { ...rest, args });
            }}
            error={
                invalid
                    ? `Not applied: write each condition as name=pattern, with commas between. The rule keeps ${held === "" ? "any arguments" : held} until this is right.`
                    : undefined
            }
            problem={key}
            placeholder="any arguments"
            mono
            className="min-w-0 flex-1 basis-48"
        />
    );
};

/** One rule of the list. */
export const RuleRow = ({
    rule,
    index,
    last,
    terms,
    coverage,
    marked,
    drop,
    lifted,
    handle,
    onChange,
    onMove,
    onRemove,
}: {
    rule: ToolRule;
    index: number;
    last: number;
    terms: PolicyTerms;
    coverage: RuleCoverage | undefined;
    /** The address names this rule. */
    marked: boolean;
    /** Where a rule that is being dragged would land, relative to this row. */
    drop: "before" | "after" | undefined;
    /** This rule is the one being dragged. */
    lifted: boolean;
    handle: ComponentProps<"button">;
    onChange: (rule: ToolRule) => void;
    onMove: (to: number) => void;
    onRemove: () => void;
}) => {
    const place = index + 1;
    const key = toolKey(index, "pattern");
    const patternError = useFieldError(key);
    const term = terms.tiers.find((entry) => entry.tier === rule.tier);
    const named = patternProblem(rule.tool) === undefined;

    return (
        <li
            data-row=""
            data-drop={drop}
            data-selected={marked ? "" : undefined}
            id={`tool-rule-${place}`}
            className={cn(
                "relative animate-arrive border-b border-line px-2 py-3 transition-[background-color,opacity] last:border-0 data-selected:bg-hover",
                lifted && "bg-hover opacity-60",
                drop === "before" && "shadow-[0_-2px_0_var(--signal)]",
                drop === "after" && "shadow-[0_2px_0_var(--signal)]"
            )}
        >
            <div className="flex flex-wrap items-start gap-x-2 gap-y-2">
                <div className="flex h-8 shrink-0 items-center gap-1 max-sm:w-full">
                    <button
                        type="button"
                        {...handle}
                        aria-label={`Rule ${place} of ${last + 1}: drag it, or press the up and down arrows, to change when it is tried`}
                        className="flex size-7 cursor-grab touch-none items-center justify-center rounded-md text-ink-3 transition-colors hover:bg-hover hover:text-ink active:cursor-grabbing"
                    >
                        <GripVertical aria-hidden="true" className="size-4" />
                    </button>
                    <span className="w-5 text-sm text-ink-2 tabular-nums max-sm:w-auto">
                        <span className="sm:hidden">Rule </span>
                        {place}
                    </span>
                    <span className="ml-auto flex items-center sm:hidden">
                        <Matches coverage={coverage} className="mr-2" />
                    </span>
                </div>
                <TextField
                    label="Tool or pattern"
                    hideLabel="wide"
                    value={rule.tool}
                    onValueChange={(tool) => onChange({ ...rule, tool })}
                    error={patternError}
                    problem={key}
                    placeholder="a tool, or a pattern such as builds_*"
                    mono
                    className="w-56 max-sm:w-full"
                />
                <Conditions rule={rule} index={index} onChange={onChange} />
                <div className="flex h-8 shrink-0 items-center gap-0.5 max-sm:w-full">
                    <Matches
                        coverage={coverage}
                        className="mr-1 w-28 text-right max-sm:hidden"
                    />
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={index === 0}
                        onClick={() => onMove(index - 1)}
                        aria-label={`Try rule ${place} earlier`}
                    >
                        <ArrowUp />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        disabled={index === last}
                        onClick={() => onMove(index + 1)}
                        aria-label={`Try rule ${place} later`}
                    >
                        <ArrowDown />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={onRemove}
                        aria-label={`Remove rule ${place}`}
                        className="max-sm:ml-auto"
                    >
                        <Trash2 />
                    </Button>
                </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 sm:pl-[60px]">
                <span className="text-xs font-medium text-ink-2 max-sm:w-full sm:sr-only">
                    A call that matches
                </span>
                <Segmented
                    aria-label={`Tier of rule ${place}`}
                    value={rule.tier}
                    onValueChange={(tier) => onChange({ ...rule, tier })}
                    options={terms.tiers.map((entry) => ({
                        value: entry.tier,
                        // The words of a person on the control; the recorded name is its hint.
                        label: (
                            <span title={tierHint(entry.tier)}>
                                {tierWords(entry.tier).label}
                            </span>
                        ),
                    }))}
                />
                {term !== undefined && (
                    <Hint
                        text={term.does}
                        className="text-sm text-ink underline decoration-line-strong decoration-dotted underline-offset-4"
                    >
                        {term.name}
                    </Hint>
                )}
            </div>
            {coverage?.shadowedBy !== undefined && (
                <State
                    tone="act"
                    className="mt-2 whitespace-normal sm:pl-[60px]"
                >
                    Never applies: rule {coverage.shadowedBy} always matches
                    first. Move this rule above it, or remove it.
                </State>
            )}
            {coverage !== undefined &&
                coverage.shadowedBy === undefined &&
                coverage.matches.length > 0 &&
                coverage.first.length === 0 && (
                    <State
                        tone="quiet"
                        className="mt-2 whitespace-normal text-ink-2 sm:pl-[60px]"
                    >
                        An earlier rule is tried first for every connected tool
                        this matches. It decides a call only when that rule's
                        conditions leave the call out.
                    </State>
                )}
            {coverage !== undefined &&
                coverage.shadowedBy === undefined &&
                coverage.counted &&
                named &&
                coverage.matches.length === 0 && (
                    <State
                        tone="act"
                        className="mt-2 whitespace-normal sm:pl-[60px]"
                    >
                        <span>
                            Matches no connected tool. Check the name{" "}
                            <Code>{rule.tool}</Code>; a tool server that is not
                            connected now has no tools to match.
                        </span>
                    </State>
                )}
        </li>
    );
};
