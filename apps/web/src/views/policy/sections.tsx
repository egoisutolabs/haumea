// The parts of the Policy editor: the accept mode, the rules, each Source's part, and the tool rules. Each part
// shows the draft and answers a changed draft; nothing here saves.
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
    AdmissionRow,
    Listed,
    PolicyConfig,
    Rule,
    SourcePolicy,
    ToolRule,
} from "@/lib/api";
import { argsOf, argsText, listedOf } from "@/lib/policy";
import { cn } from "@/lib/utils";

export interface PartProps {
    policy: PolicyConfig;
    change: (next: PolicyConfig) => void;
}

const MODES: [string, string][] = [
    ["off", "haumea starts work only when an allowed person asks it."],
    [
        "observe",
        "haumea records what it would start by itself, and starts none of it. A person's request still runs.",
    ],
    ["auto", "haumea starts work by itself where an enabled rule matches."],
];

export const Block = ({
    title,
    hint,
    action,
    children,
}: {
    title: string;
    hint: string;
    action?: ReactNode;
    children: ReactNode;
}) => (
    <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
                <h3 className="font-medium">{title}</h3>
                <p className="text-sm text-muted-foreground">{hint}</p>
            </div>
            {action}
        </div>
        {children}
    </section>
);

const Select = ({
    value,
    options,
    onChange,
    label,
}: {
    value: string;
    options: readonly string[];
    onChange: (value: string) => void;
    label: string;
}) => (
    <select
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-8 rounded-md border bg-background px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
        {options.map((option) => (
            <option key={option} value={option}>
                {option}
            </option>
        ))}
    </select>
);

/** A switch that slides. */
const Toggle = ({
    on,
    onChange,
    label,
}: {
    on: boolean;
    onChange: (on: boolean) => void;
    label: string;
}) => (
    <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={() => onChange(!on)}
        className={cn(
            "flex h-5 w-9 shrink-0 items-center rounded-full px-0.5 transition-colors",
            on ? "justify-end bg-emerald-500" : "justify-start bg-muted"
        )}
    >
        <motion.span
            layout
            transition={{ type: "spring", stiffness: 600, damping: 34 }}
            className="size-4 rounded-full bg-white shadow"
        />
    </button>
);

export const ModePart = ({ policy, change }: PartProps) => (
    <Block
        title="Accept mode"
        hint="Whether haumea may start work that nobody asked for."
    >
        <Card>
            <CardContent className="flex flex-wrap items-center gap-3">
                {MODES.map(([mode]) => (
                    <button
                        key={mode}
                        type="button"
                        onClick={() => change({ ...policy, mode })}
                        className={cn(
                            "relative rounded-lg px-4 py-1.5 text-sm transition-colors",
                            mode === policy.mode
                                ? "font-medium"
                                : "text-muted-foreground hover:text-foreground"
                        )}
                    >
                        {mode === policy.mode && (
                            <motion.span
                                layoutId="mode"
                                className="absolute inset-0 rounded-lg bg-primary/10 ring-1 ring-primary/30"
                            />
                        )}
                        <span className="relative">{mode}</span>
                    </button>
                ))}
                <span className="text-sm text-muted-foreground">
                    {new Map(MODES).get(policy.mode)}
                </span>
            </CardContent>
        </Card>
    </Block>
);

const RULE_ID = /^[a-z0-9_-]{1,80}$/;

/** The `when` of a rule as JSON text, and back; `undefined` when the text is not a JSON object. */
const whenOf = (text: string): Rule["when"] | "invalid" => {
    if (text.trim() === "") return undefined;

    if (!text.trim().startsWith("{")) return "invalid";

    try {
        // SAFETY: haumea checks the shape again when the Policy is saved, and refuses an unknown field.
        const parsed: Rule["when"] = JSON.parse(text);

        return parsed;
    } catch {
        return "invalid";
    }
};

const RuleCard = ({
    rule,
    onChange,
    onRemove,
}: {
    rule: Rule;
    onChange: (rule: Rule) => void;
    onRemove: () => void;
}) => {
    const [when, setWhen] = useState(
        rule.when === undefined ? "" : JSON.stringify(rule.when)
    );

    const [tools, setTools] = useState((rule.tools ?? []).join(", "));

    const invalid = whenOf(when) === "invalid";

    return (
        <motion.div
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98 }}
            className={cn(
                "space-y-2 rounded-xl border bg-card p-4",
                !rule.enabled && "opacity-70"
            )}
        >
            <div className="flex items-center gap-3">
                <Toggle
                    on={rule.enabled}
                    onChange={(enabled) => onChange({ ...rule, enabled })}
                    label={`Rule ${rule.id} on`}
                />
                <Input
                    value={rule.name}
                    onChange={(event) =>
                        onChange({ ...rule, name: event.target.value })
                    }
                    aria-label="Name of the rule"
                    className="h-8 max-w-64 font-medium"
                />
                <span className="font-mono text-xs text-muted-foreground">
                    {rule.id}
                </span>
                <Button
                    variant="ghost"
                    size="icon-sm"
                    className="ml-auto text-muted-foreground"
                    onClick={onRemove}
                    aria-label={`Remove the rule ${rule.id}`}
                >
                    <Trash2 />
                </Button>
            </div>
            <Textarea
                value={rule.instruction}
                onChange={(event) =>
                    onChange({ ...rule, instruction: event.target.value })
                }
                aria-label="What the agent does for work of this rule"
                placeholder="What the agent does for work this rule starts"
                className="min-h-16 text-sm"
            />
            <div className="flex items-center gap-2">
                <span className="shrink-0 text-xs text-muted-foreground">
                    Only events with
                </span>
                <Input
                    value={when}
                    onChange={(event) => {
                        setWhen(event.target.value);

                        const parsed = whenOf(event.target.value);

                        if (parsed === "invalid") return;

                        const { when: _old, ...rest } = rule;

                        onChange(
                            parsed === undefined
                                ? rest
                                : { ...rest, when: parsed }
                        );
                    }}
                    aria-invalid={invalid}
                    placeholder='any event (or JSON, such as {"source":"alerts","signal":"failing"})'
                    className="h-8 font-mono text-xs"
                />
            </div>
            <div className="flex items-center gap-2">
                <span className="shrink-0 text-xs text-muted-foreground">
                    Runs without a question
                </span>
                <Input
                    value={tools}
                    onChange={(event) => {
                        setTools(event.target.value);

                        const names = event.target.value
                            .split(",")
                            .map((name) => name.trim())
                            .filter((name) => name !== "");

                        const { tools: _old, ...rest } = rule;

                        onChange(
                            names.length === 0
                                ? rest
                                : { ...rest, tools: names }
                        );
                    }}
                    aria-label="Tools this rule's work runs without a question"
                    placeholder="no tool (or names of auto tools, such as jira_create_issue, records_add_*)"
                    className="h-8 font-mono text-xs"
                />
            </div>
            {invalid && (
                <p className="text-xs text-red-500">
                    This is not a JSON object; the rule keeps its last valid
                    condition.
                </p>
            )}
        </motion.div>
    );
};

export const RulesPart = ({ policy, change }: PartProps) => {
    const [id, setId] = useState("");
    const usable = RULE_ID.test(id) && !policy.rules.some((r) => r.id === id);

    const add = () => {
        if (!usable) return;

        change({
            ...policy,
            rules: [
                ...policy.rules,
                { id, name: id, enabled: false, instruction: "" },
            ],
        });
        setId("");
    };

    return (
        <Block
            title="Rules"
            hint="The kinds of work haumea may start by itself. A rule that is off matches nothing."
            action={
                <div className="flex gap-2">
                    <Input
                        value={id}
                        onChange={(event) => setId(event.target.value)}
                        onKeyDown={(event) => event.key === "Enter" && add()}
                        placeholder="new-rule-id"
                        className="h-8 w-44 font-mono text-xs"
                    />
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!usable}
                        onClick={add}
                    >
                        <Plus /> Add rule
                    </Button>
                </div>
            }
        >
            <div className="space-y-2">
                {policy.rules.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                        No rules: haumea starts work only on a person's request.
                    </p>
                )}
                <AnimatePresence initial={false}>
                    {policy.rules.map((rule) => (
                        <RuleCard
                            key={rule.id}
                            rule={rule}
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
                </AnimatePresence>
            </div>
        </Block>
    );
};

/** A list of people or bots: each one a chip that can be removed, and a field that adds one. */
const People = ({
    title,
    empty,
    list,
    onChange,
}: {
    title: string;
    empty: string;
    list: Listed[];
    onChange: (list: Listed[]) => void;
}) => {
    const [text, setText] = useState("");

    const add = () => {
        const entry = listedOf(text);

        if (entry === undefined || list.some((old) => old.id === entry.id))
            return;

        onChange([...list, entry]);
        setText("");
    };

    return (
        <div className="space-y-1.5">
            <div className="text-xs text-muted-foreground">
                {title} ({list.length})
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
                {list.length === 0 && (
                    <span className="text-sm text-muted-foreground">
                        {empty}
                    </span>
                )}
                <AnimatePresence initial={false}>
                    {list.map((entry) => (
                        <motion.span
                            key={entry.id}
                            layout
                            initial={{ opacity: 0, scale: 0.8 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.8 }}
                            title={entry.id}
                            className="flex items-center gap-1 rounded-full border py-0.5 pr-1 pl-2.5 text-xs"
                        >
                            {entry.name ?? entry.id}
                            <button
                                type="button"
                                aria-label={`Remove ${entry.name ?? entry.id}`}
                                onClick={() =>
                                    onChange(
                                        list.filter(
                                            (old) => old.id !== entry.id
                                        )
                                    )
                                }
                                className="rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                            >
                                <X className="size-3" />
                            </button>
                        </motion.span>
                    ))}
                </AnimatePresence>
            </div>
            <Input
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && add()}
                placeholder="id, or id | name, then Enter"
                className="h-8 max-w-72 text-xs"
            />
        </div>
    );
};

const CELLS: {
    key: keyof AdmissionRow;
    label: string;
    options: readonly string[];
    preset: string;
}[] = [
    {
        key: "listedUnaddressed",
        label: "Allowed person, not addressed",
        options: ["inferred", "ignore"],
        preset: "inferred",
    },
    {
        key: "unlistedAddressed",
        label: "Other person, addressed",
        options: ["explicit", "inferred", "ignore"],
        preset: "ignore",
    },
    {
        key: "unlistedUnaddressed",
        label: "Other person or event, not addressed",
        options: ["inferred", "ignore"],
        preset: "ignore",
    },
];

const Admission = ({
    part,
    onChange,
}: {
    part: SourcePolicy;
    onChange: (admission: SourcePolicy["admission"]) => void;
}) => {
    const [row, setRow] = useState("");

    const add = () => {
        const name = row.trim();

        if (name === "" || part.admission[name] !== undefined) return;

        onChange({ ...part.admission, [name]: {} });
        setRow("");
    };

    return (
        <div className="space-y-2">
            <div className="text-xs text-muted-foreground">
                What a message that does not address haumea, or comes from
                another person, becomes in each place
            </div>
            {Object.entries(part.admission).map(([name, cells]) => (
                <div
                    key={name}
                    className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-3 py-2"
                >
                    <span className="min-w-32 font-mono text-xs">{name}</span>
                    {CELLS.map((cell) => (
                        <label
                            key={cell.key}
                            className="flex items-center gap-2 text-xs text-muted-foreground"
                        >
                            {cell.label}
                            <Select
                                label={`${name}: ${cell.label}`}
                                value={cells[cell.key] ?? cell.preset}
                                options={cell.options}
                                onChange={(value) =>
                                    onChange({
                                        ...part.admission,
                                        [name]: { ...cells, [cell.key]: value },
                                    })
                                }
                            />
                        </label>
                    ))}
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        className="ml-auto text-muted-foreground"
                        aria-label={`Remove the place ${name}`}
                        onClick={() =>
                            onChange(
                                Object.fromEntries(
                                    Object.entries(part.admission).filter(
                                        ([key]) => key !== name
                                    )
                                )
                            )
                        }
                    >
                        <Trash2 />
                    </Button>
                </div>
            ))}
            <Input
                value={row}
                onChange={(event) => setRow(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && add()}
                placeholder="A place (the Source's row, or * for every other place), then Enter"
                className="h-8 max-w-96 text-xs"
            />
        </div>
    );
};

export const SourcesPart = ({
    policy,
    change,
    configured,
}: PartProps & { configured: string[] }) => {
    const ids = Array.from(
        new Set([...configured, ...Object.keys(policy.sources)])
    );

    const set = (id: string, part: SourcePolicy | undefined) =>
        change({
            ...policy,
            sources: Object.fromEntries([
                ...Object.entries(policy.sources).filter(([key]) => key !== id),
                ...(part === undefined ? [] : [[id, part] as const]),
            ]),
        });

    return (
        <Block
            title="Who may start work"
            hint="Per Source: the people haumea obeys, the bots it listens to, and what it does with a message in each place."
        >
            <div className="space-y-3">
                {ids.map((id) => {
                    const part = policy.sources[id];

                    return (
                        <Card key={id}>
                            <CardContent className="space-y-4">
                                <div className="flex items-center gap-3">
                                    <span className="font-medium">{id}</span>
                                    {part === undefined ? (
                                        <>
                                            <span className="text-sm text-muted-foreground">
                                                Not in the Policy: every message
                                                of this Source is ignored.
                                            </span>
                                            <Button
                                                size="sm"
                                                variant="outline"
                                                className="ml-auto"
                                                onClick={() =>
                                                    set(id, {
                                                        allowed: [],
                                                        bots: [],
                                                        admission: {},
                                                    })
                                                }
                                            >
                                                <Plus /> Add to the Policy
                                            </Button>
                                        </>
                                    ) : (
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            className="ml-auto text-muted-foreground"
                                            onClick={() => set(id, undefined)}
                                        >
                                            Remove from the Policy
                                        </Button>
                                    )}
                                </div>
                                {part !== undefined && (
                                    <>
                                        <div className="grid gap-4 md:grid-cols-2">
                                            <People
                                                title="Allowed people"
                                                empty="Nobody: no person can ask haumea here."
                                                list={part.allowed}
                                                onChange={(allowed) =>
                                                    set(id, {
                                                        ...part,
                                                        allowed,
                                                    })
                                                }
                                            />
                                            <People
                                                title="Bots it listens to"
                                                empty="None."
                                                list={part.bots}
                                                onChange={(bots) =>
                                                    set(id, { ...part, bots })
                                                }
                                            />
                                        </div>
                                        <Admission
                                            part={part}
                                            onChange={(admission) =>
                                                set(id, { ...part, admission })
                                            }
                                        />
                                    </>
                                )}
                            </CardContent>
                        </Card>
                    );
                })}
            </div>
        </Block>
    );
};

const TIERS = ["read", "auto", "confirm", "deny"] as const;

const TIER_TONES = new Map([
    ["read", "border-l-emerald-500"],
    ["auto", "border-l-sky-500"],
    ["confirm", "border-l-amber-500"],
    ["deny", "border-l-red-500"],
]);

/**
 * The argument patterns of one tool rule. A text that is not `name=pattern` parts changes nothing: the rule keeps
 * the patterns it had, and the field says what is wrong. An empty text means any arguments.
 */
const ArgsInput = ({
    rule,
    onChange,
}: {
    rule: ToolRule;
    onChange: (rule: ToolRule) => void;
}) => {
    const [invalid, setInvalid] = useState(false);

    return (
        <div className="min-w-48 flex-1">
            <Input
                key={argsText(rule.args)}
                defaultValue={argsText(rule.args)}
                onBlur={(event) => {
                    const args = argsOf(event.target.value);

                    setInvalid(args === "invalid");

                    if (args === "invalid") return;

                    const { args: _old, ...rest } = rule;

                    onChange(args === undefined ? rest : { ...rest, args });
                }}
                aria-label="Argument patterns"
                aria-invalid={invalid}
                placeholder="any arguments (or job=*-staging, branch=main)"
                className="h-8 w-full font-mono text-xs"
            />
            {invalid && (
                <p className="mt-1 text-xs text-red-500">
                    Not applied: write each part as name=pattern, with commas
                    between. The rule keeps{" "}
                    {rule.args === undefined
                        ? "any arguments"
                        : argsText(rule.args)}
                    .
                </p>
            )}
        </div>
    );
};

export const ToolsPart = ({ policy, change }: PartProps) => {
    const set = (tools: ToolRule[]) => change({ ...policy, tools });

    const update = (index: number, rule: ToolRule) =>
        set(policy.tools.map((old, at) => (at === index ? rule : old)));

    const move = (index: number, by: number) => {
        const tools = policy.tools.slice();
        const [rule] = tools.splice(index, 1);

        if (rule === undefined) return;

        tools.splice(index + by, 0, rule);
        set(tools);
    };

    return (
        <Block
            title="Tool rules"
            hint="Tried in this order; the first rule that matches a call decides its tier. There is no default: a call that no rule matches does not run."
            action={
                <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                        set([...policy.tools, { tool: "", tier: "confirm" }])
                    }
                >
                    <Plus /> Add tool rule
                </Button>
            }
        >
            <div className="space-y-1.5">
                {policy.tools.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                        No tool rules: haumea can call no tool.
                    </p>
                )}
                {policy.tools.map((rule, index) => (
                    <motion.div
                        // The order is the meaning of the list, so the place is the key.
                        key={index}
                        layout
                        className={cn(
                            "flex flex-wrap items-center gap-2 rounded-lg border border-l-4 bg-card px-3 py-2",
                            TIER_TONES.get(rule.tier)
                        )}
                    >
                        <span className="w-5 text-xs text-muted-foreground tabular-nums">
                            {index + 1}
                        </span>
                        <Input
                            value={rule.tool}
                            onChange={(event) =>
                                update(index, {
                                    ...rule,
                                    tool: event.target.value,
                                })
                            }
                            aria-label="Tool name or pattern"
                            placeholder="tool name, or a pattern such as builds_*"
                            className="h-8 w-56 font-mono text-xs"
                        />
                        <ArgsInput
                            rule={rule}
                            onChange={(next) => update(index, next)}
                        />
                        <Select
                            label="Tier"
                            value={rule.tier}
                            options={TIERS}
                            onChange={(tier) =>
                                update(index, { ...rule, tier })
                            }
                        />
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={index === 0}
                            onClick={() => move(index, -1)}
                            aria-label="Try this rule earlier"
                        >
                            <ArrowUp />
                        </Button>
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={index === policy.tools.length - 1}
                            onClick={() => move(index, 1)}
                            aria-label="Try this rule later"
                        >
                            <ArrowDown />
                        </Button>
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground"
                            onClick={() =>
                                set(
                                    policy.tools.filter((_, at) => at !== index)
                                )
                            }
                            aria-label="Remove this tool rule"
                        >
                            <Trash2 />
                        </Button>
                    </motion.div>
                ))}
            </div>
        </Block>
    );
};
