// Owns the section for the tool rules: the list in the order haumea tries them, where the first rule that matches
// a call decides it, and the connected tools that no rule covers, each with one press that adds a rule for it.
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EmptyLine } from "@/components/list-states";
import { Section } from "@/components/page";
import { State } from "@/components/state";
import { Button } from "@/components/ui/button";
import { Code } from "@/components/ui/kbd";
import type { ToolRule } from "@/lib/api";
import { moved, ruleFor } from "@/lib/policy";
import { useRoute } from "@/lib/route";
import { count, type PartProps } from "@/views/policy/shared";
import { useReorder } from "@/views/policy/tools/reorder";
import { RuleRow } from "@/views/policy/tools/row";

let made = 0;

/** A name for a rule on the page, so its fields stay with it when it moves. It is not part of the Policy. */
const mark = (): number => {
    made += 1;

    return made;
};

/** The connected tools no rule covers. */
const Uncovered = ({
    tools,
    onAdd,
}: {
    tools: readonly string[];
    onAdd: (tool: string) => void;
}) => (
    <Section
        title="Connected tools no rule covers"
        aside={tools.length === 0 ? "none" : `${tools.length} cannot be called`}
    >
        {tools.length === 0 ? (
            <EmptyLine>
                Every connected tool has a rule. A tool that connects later and
                fits no rule shows here: it cannot be called until a rule names
                it.
            </EmptyLine>
        ) : (
            <>
                <p className="text-sm text-ink-2">
                    There is no default: haumea cannot call these, whatever the
                    tool says about itself.
                </p>
                <ul aria-label="Connected tools no rule covers">
                    {tools.map((tool) => (
                        <li
                            key={tool}
                            className="flex items-center gap-3 border-b border-line py-1.5 pl-2 last:border-0"
                        >
                            <span className="min-w-0 flex-1 truncate">
                                <Code>{tool}</Code>
                            </span>
                            <Button
                                size="sm"
                                aria-label={`Add a rule for ${tool}`}
                                onClick={() => onAdd(tool)}
                            >
                                <Plus /> Add a rule
                            </Button>
                        </li>
                    ))}
                </ul>
            </>
        )}
    </Section>
);

/** The tool rules in their order, and what they leave out. */
export const ToolsPart = ({ policy, change, review, fresh }: PartProps) => {
    const { tools } = policy;
    const [marks, setMarks] = useState(() => tools.map(mark));
    // The rule a link named (`?rule=3`): it is marked, and brought into sight one time.
    const named = Number(useRoute().query["rule"] ?? "");
    const shown = useRef(false);

    // The marks follow the rules: a list that changed from outside this section starts again.
    const keys = marks.length === tools.length ? marks : tools.map(mark);

    if (keys !== marks) setMarks(keys);

    const set = (next: ToolRule[], nextMarks: number[]) => {
        setMarks(nextMarks);
        change({ ...policy, tools: next });
    };

    const reorder = useReorder(tools.length, (from, to) =>
        set(moved(tools, from, to), moved(keys, from, to))
    );

    const add = (rule: ToolRule) => set([...tools, rule], [...keys, mark()]);

    useEffect(() => {
        if (shown.current || !Number.isInteger(named) || named < 1) return;

        shown.current = true;
        document
            .getElementById(`tool-rule-${named}`)
            ?.scrollIntoView?.({ block: "center" });
    }, [named]);

    const { dragging } = reorder;
    const coverage = fresh ? review.tools : undefined;

    const warned = (coverage?.rules ?? []).filter(
        (rule) => rule.shadowedBy !== undefined
    ).length;

    return (
        <div className="space-y-10">
            <Section
                title="Tool rules"
                aside={
                    warned > 0 ? (
                        <State tone="act">
                            {count(warned, "rule")} never{" "}
                            {warned === 1 ? "applies" : "apply"}
                        </State>
                    ) : (
                        count(tools.length, "rule")
                    )
                }
            >
                <p className="text-sm text-ink-2">
                    haumea tries the rules from the top. The first one that
                    matches a call decides it, so the order matters. A call no
                    rule matches does not run.
                </p>
                {tools.length === 0 ? (
                    <EmptyLine>
                        No tool rule: haumea can call no tool. Add a rule for a
                        tool, or for a group with a pattern such as{" "}
                        <Code>builds_*</Code>.
                    </EmptyLine>
                ) : (
                    <div
                        aria-hidden="true"
                        className="flex gap-2 border-b border-line px-2 pt-2 pb-1 text-xs font-medium text-ink-3 max-sm:hidden"
                    >
                        <span className="w-[52px] shrink-0">Tried</span>
                        <span className="w-56 shrink-0">Tool or pattern</span>
                        <span className="flex-1">
                            Only when the arguments match
                        </span>
                        <span className="w-[200px] shrink-0 pr-[88px] text-right">
                            Connected tools
                        </span>
                    </div>
                )}
                <ul
                    ref={reorder.list}
                    aria-label="Tool rules, in the order they are tried"
                >
                    {tools.map((rule, index) => (
                        <RuleRow
                            key={keys[index] ?? index}
                            rule={rule}
                            index={index}
                            last={tools.length - 1}
                            terms={review.terms}
                            coverage={coverage?.rules[index]}
                            marked={named === index + 1}
                            lifted={dragging?.from === index}
                            drop={
                                dragging === undefined ||
                                dragging.to !== index ||
                                dragging.to === dragging.from
                                    ? undefined
                                    : dragging.to < dragging.from
                                      ? "before"
                                      : "after"
                            }
                            handle={reorder.handle(index)}
                            onChange={(next) =>
                                set(
                                    tools.map((old, at) =>
                                        at === index ? next : old
                                    ),
                                    keys
                                )
                            }
                            onMove={(to) => reorder.move(index, to)}
                            onRemove={() =>
                                set(
                                    tools.filter((_, at) => at !== index),
                                    keys.filter((_, at) => at !== index)
                                )
                            }
                        />
                    ))}
                </ul>
                <p role="status" className="sr-only">
                    {reorder.said}
                </p>
                <div className="pt-2">
                    <Button onClick={() => add({ tool: "", tier: "confirm" })}>
                        <Plus /> Add a tool rule
                    </Button>
                </div>
            </Section>
            <Uncovered
                tools={review.tools.uncovered}
                onAdd={(tool) => add(ruleFor(tool))}
            />
        </div>
    );
};
