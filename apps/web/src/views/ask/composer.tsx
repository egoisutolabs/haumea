// Owns the field a person writes a message in: ui-sdk's prompt input (`token-input` with a `trigger-menu`).
// Typing `/` at the start lists the tools with what the Policy does with each; choosing one asks for its arguments
// from its schema, one after the other, and puts the call in the line as a token. `@` lists the open work, and the
// message then goes to that work. Enter sends and Shift with Enter makes a new line; the Up arrow in an empty field
// brings back the messages sent before; `/` from the page puts the cursor here and Escape takes it out. The line
// under the field says truthfully who reads the message, and what a call in the field will do.
import { useShortcut } from "@ui-sdk/react/shortcuts";
import {
    createTokenInputController,
    defaultCodec,
    fromText,
    toLabel,
    toText,
    TokenInput,
    TokenInputEditor,
    type TokenInputValue,
} from "@ui-sdk/react/token-input";
import {
    TriggerMenu,
    TriggerMenuContent,
    TriggerMenuEmpty,
    TriggerMenuHint,
    TriggerMenuItem,
    TriggerMenuList,
} from "@ui-sdk/react/trigger-menu";
import { ArrowUp } from "lucide-react";
import {
    type KeyboardEvent,
    type ReactNode,
    useEffect,
    useRef,
    useState,
} from "react";
import { Button } from "@/components/ui/button";
import { type Capability } from "@/lib/api/answers";
import { type Json } from "@/lib/result-data";
import { cn } from "@/lib/utils";
import { tierWords } from "@/lib/words/tiers";
import { type Turn } from "@/views/ask/use-conversation";

const PLACEHOLDERS: Record<Turn, string> = {
    haumea: "haumea is working. You can add a message",
    person: "Answer haumea",
    nobody: "Ask haumea, or tell it what to do. / for a tool, @ for work",
};

type Tool = Capability["tools"][number];

/** A piece of open work a message can be about. */
export interface WorkChoice {
    id: string;
    title: string;
    /** The conversation of Ask the work belongs to: a message about it goes there. */
    conversation: string;
}

/** What a tool token stands for: the tool, and its arguments as the person typed them. */
interface ToolCall {
    tool: string;
    args: Record<string, string>;
}

const readCall = (value: string): ToolCall | undefined => {
    try {
        // SAFETY: a tool token's value is written by `callValue` below.
        const read = JSON.parse(value) as Partial<ToolCall>;

        return typeof read.tool === "string" &&
            typeof read.args === "object" &&
            read.args !== null
            ? { tool: read.tool, args: read.args }
            : undefined;
    } catch {
        return undefined;
    }
};

const callValue = (call: ToolCall): string => JSON.stringify(call);

/**
 * The arguments of a call as the tool's schema types them: a number is a number, a boolean a boolean, a list or
 * an object is read as JSON. Answers the problem as a sentence when a value does not fit its type.
 */
export const typedArguments = (
    tool: Tool | undefined,
    args: Readonly<Record<string, string>>
): { args: Record<string, Json> } | { problem: string } => {
    const typed: Record<string, Json> = {};

    for (const [name, written] of Object.entries(args)) {
        const type = tool?.arguments.find((entry) => entry.name === name)?.type;
        const text = written.trim();

        if (text === "") continue;

        if (type === "number" || type === "integer") {
            const value = Number(text);

            if (!Number.isFinite(value))
                return {
                    problem: `${name} of ${tool?.name ?? "the tool"} must be a number, and "${text}" is none.`,
                };

            typed[name] = value;
        } else if (type === "boolean") {
            if (text !== "true" && text !== "false")
                return {
                    problem: `${name} of ${tool?.name ?? "the tool"} must be true or false.`,
                };

            typed[name] = text === "true";
        } else if (type === "array" || type === "object") {
            try {
                typed[name] = JSON.parse(text);
            } catch {
                return {
                    problem: `${name} of ${tool?.name ?? "the tool"} must be JSON, such as ${type === "array" ? '["a"]' : '{"key":"value"}'}.`,
                };
            }
        } else typed[name] = text;
    }

    const missing = (tool?.arguments ?? []).find(
        (entry) => entry.required && typed[entry.name] === undefined
    );

    return missing === undefined
        ? { args: typed }
        : {
              problem: `${tool?.name ?? "The tool"} needs ${missing.name}.`,
          };
};

/**
 * What a value of the field sends: its words, with each tool token written as the call the model that answers
 * reads, and the work it is about when it names one. A call whose arguments do not fit answers the problem.
 */
export const messageOf = (
    value: TokenInputValue,
    capability: Capability | undefined
): { text: string; about?: WorkChoice } | { problem: string } => {
    let about: WorkChoice | undefined;
    const parts: string[] = [];

    for (const segment of value) {
        if (typeof segment === "string") {
            parts.push(segment);
            continue;
        }

        if (segment.type === "work") {
            try {
                // SAFETY: a work token's value is a `WorkChoice`, written below.
                about = JSON.parse(segment.value) as WorkChoice;
            } catch {
                about = undefined;
            }

            continue;
        }

        const call = readCall(segment.value);

        if (call === undefined) {
            parts.push(segment.label);
            continue;
        }

        const typed = typedArguments(
            capability?.tools.find((tool) => tool.name === call.tool),
            call.args
        );

        if ("problem" in typed) return typed;

        parts.push(
            capability?.model.rules === false
                ? `Call the tool ${call.tool} with ${JSON.stringify(typed.args)}.`
                : `call ${call.tool} ${JSON.stringify(typed.args)}`
        );
    }

    const text = parts
        .join("")
        .replace(/[ \t]+/g, " ")
        .trim();

    return about === undefined ? { text } : { text, about };
};

/** The draft of the field as text that survives a reload: its tokens are kept in ui-sdk's own text form. */
const draftOf = (value: TokenInputValue): string =>
    value.every((segment) => typeof segment === "string")
        ? value.join("")
        : toText(value, defaultCodec);

const valueOf = (draft: string): TokenInputValue =>
    draft === "" ? [] : fromText(draft, defaultCodec);

/** The label of a tool token: the call as a person reads it. */
const callLabel = (call: ToolCall): string =>
    [
        call.tool,
        ...Object.entries(call.args)
            .filter(([, value]) => value !== "")
            .map(([name, value]) => `${name}=${value}`),
    ].join(" ");

/** What the Policy does with a tool, as the group it stands in. */
const GROUPS = [
    { id: "runs", label: "Runs at once", tiers: ["read", "auto"] },
    { id: "asks", label: "Asks you first", tiers: ["confirm"] },
    { id: "never", label: "No permission: cannot be called", tiers: ["deny"] },
] as const;

/** Whether a person is in a place that takes the arrow keys itself: a field, a list, a menu. */
const elsewhere = (): boolean => {
    const active = document.activeElement;

    return active !== null && active !== document.body;
};

/**
 * The composer of a conversation. `sent` are the person's earlier messages here, oldest first. `submit` sends a
 * text, to the conversation of the work it is about when it names one.
 */
export const Composer = ({
    draft,
    setDraft,
    submit,
    sending,
    sent,
    turn,
    hint,
    capability,
    work = [],
    place,
    stuck = false,
}: {
    draft: string;
    setDraft: (text: string) => void;
    submit: (text: string, conversation?: string) => void;
    sending: boolean;
    sent: readonly string[];
    turn: Turn;
    /** What stands under the field. */
    hint: ReactNode;
    capability: Capability | undefined;
    /** The open work a message can be about. */
    work?: readonly WorkChoice[];
    /** Names the conversation: another one has a field of its own. */
    place: string;
    /** haumea does not go on by itself now: the field does not say that it works. */
    stuck?: boolean;
}) => {
    const [prompt] = useState(createTokenInputController);
    const [problem, setProblem] = useState<string>();
    // Where the Up arrow is in the messages sent before: 0 is the newest. Nothing while a person types.
    const back = useRef<number | undefined>(undefined);
    const editor = useRef<HTMLDivElement>(null);
    const [value, setValue] = useState<TokenInputValue>(() => valueOf(draft));

    // The draft changed from outside the field: an example was chosen, or a sent message cleared it.
    useEffect(() => {
        if (draft !== draftOf(prompt.getValue())) {
            prompt.setValue(valueOf(draft));
            setValue(valueOf(draft));
        }
    }, [draft, prompt]);

    const send = (now: TokenInputValue) => {
        const message = messageOf(now, capability);

        if ("problem" in message) {
            setProblem(message.problem);

            return;
        }

        setProblem(undefined);

        if (message.text === "" || sending) return;

        back.current = undefined;
        submit(message.text, message.about?.conversation);
    };

    useShortcut("/", () => prompt.focus({ at: "end" }), {
        description: "Write a message (in Ask)",
        // In the field a slash is a slash: it opens the list of the tools.
        when: () => document.activeElement !== editor.current,
    });

    useShortcut("escape", () => editor.current?.blur(), {
        allowInInput: true,
        when: () => document.activeElement === editor.current || !elsewhere(),
        description: "Leave the message field (in Ask)",
    });

    /** Steps through the messages sent before: `older` goes back, else forward to an empty field. */
    const recall = (older: boolean): boolean => {
        const at = back.current;
        const next = older ? (at ?? -1) + 1 : (at ?? 0) - 1;

        if (older ? next >= sent.length : at === undefined) return false;

        const text = next < 0 ? "" : (sent[sent.length - 1 - next] ?? "");

        back.current = next < 0 ? undefined : next;
        prompt.setValue(text === "" ? [] : [text]);
        prompt.focus({ at: "end" });

        return true;
    };

    // From the page, Up goes to the field with the last message in it.
    useShortcut(
        "arrowup",
        () => {
            if (toLabel(prompt.getValue()).trim() === "") recall(true);
            else prompt.focus({ at: "end" });
        },
        {
            when: () => !elsewhere(),
            description: "Edit your last message again (in Ask)",
        }
    );

    const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
        const label = toLabel(prompt.getValue());
        // The arrows recall only from an empty field, or while a recalled message stands in it untouched.

        const recalled =
            back.current !== undefined &&
            label === sent[sent.length - 1 - back.current];

        if (event.key === "ArrowUp" && (label === "" || recalled)) {
            if (recall(true)) event.preventDefault();
        } else if (event.key === "ArrowDown" && recalled) {
            if (recall(false)) event.preventDefault();
        }
    };

    const tools = capability?.tools ?? [];

    // A call in the field: the line under it says what the Policy does with it, before it is sent.
    const call = value
        .flatMap((segment) =>
            typeof segment !== "string" && segment.type === "tool"
                ? [readCall(segment.value)]
                : []
        )
        .find((entry) => entry !== undefined);

    const tier = tools.find((tool) => tool.name === call?.tool)?.tier;

    return (
        <div className="mx-auto w-full max-w-3xl px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-8 sm:pb-5">
            <TokenInput
                key={place}
                controller={prompt}
                defaultValue={valueOf(draft)}
                onValueChange={(next) => {
                    setValue(next);
                    setProblem(undefined);
                    setDraft(draftOf(next));
                }}
                onSubmit={send}
            >
                <div
                    data-turn={turn}
                    className={cn(
                        "flex items-end gap-2 rounded-lg border bg-surface p-1.5 transition-colors duration-(--base) focus-within:border-signal focus-within:ring-2 focus-within:ring-signal/20",
                        turn === "person" ? "border-signal" : "border-edge"
                    )}
                >
                    <TokenInputEditor
                        ref={editor}
                        aria-label="Message to haumea"
                        aria-keyshortcuts="/"
                        aria-invalid={problem === undefined ? undefined : true}
                        placeholder={
                            stuck
                                ? "You can write. haumea stores the message"
                                : PLACEHOLDERS[turn]
                        }
                        onKeyDown={onKey}
                        className="max-h-48 min-h-8 min-w-0 flex-1 overflow-y-auto px-2 py-1.5 text-base leading-relaxed break-words whitespace-pre-wrap outline-none"
                    />
                    <Button
                        variant="primary"
                        size="icon"
                        disabled={toLabel(value).trim() === "" || sending}
                        onClick={() => send(prompt.getValue())}
                        aria-label="Send"
                    >
                        <ArrowUp />
                    </Button>
                </div>
                <TriggerMenu
                    triggers={[
                        {
                            char: "/",
                            boundary: "start",
                            type: "tool",
                            items: tools.map((tool) => ({
                                value: tool.name,
                                label: tool.name,
                                keywords: tool.description
                                    .toLowerCase()
                                    .split(/\W+/)
                                    .filter((word) => word.length > 3),
                                disabled: tool.tier === "deny",
                                arguments: tool.arguments.map((argument) => ({
                                    name: argument.name,
                                    hint: argument.required
                                        ? `<${argument.name}>`
                                        : `[${argument.name}]`,
                                    required: argument.required,
                                })),
                            })),
                            insert: (item, details) => {
                                const made: ToolCall = {
                                    tool: item.value,
                                    args: details.arguments,
                                };

                                return {
                                    type: "tool",
                                    value: callValue(made),
                                    label: callLabel(made),
                                };
                            },
                        },
                        {
                            char: "@",
                            type: "work",
                            spaces: true,
                            items: work.map((entry) => ({
                                value: entry.id,
                                label: entry.title,
                            })),
                            insert: (item) => ({
                                type: "work",
                                value: JSON.stringify(
                                    work.find(
                                        (entry) => entry.id === item.value
                                    )
                                ),
                                label: `@${item.label}`,
                            }),
                        },
                    ]}
                >
                    <TriggerMenuHint className="text-ink-3" />
                    <TriggerMenuContent
                        side="top"
                        sideOffset={8}
                        className="z-50 max-h-72 w-96 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border border-line bg-surface p-1 text-sm shadow-pop"
                    >
                        <TriggerMenuEmpty className="px-2 py-1.5 text-ink-3">
                            Nothing matches. A tool must be connected, and work
                            must be open.
                        </TriggerMenuEmpty>
                        <TriggerMenuList>
                            {(state) => {
                                // SAFETY: the items of this menu are the ones given above: a tool or a piece of
                                // work, each with a value and a label.
                                const listed = state.items as {
                                    value: string;
                                    label: string;
                                    disabled?: boolean;
                                }[];

                                const named = new Map(
                                    tools.map((tool) => [tool.name, tool])
                                );

                                const row = (item: (typeof listed)[number]) => {
                                    const tool = named.get(item.value);

                                    return (
                                        <TriggerMenuItem
                                            key={item.value}
                                            value={item.value}
                                            label={item.label}
                                            disabled={item.disabled === true}
                                            className="flex cursor-default flex-col gap-0.5 rounded-md px-2 py-1.5 outline-none data-disabled:opacity-55 data-highlighted:bg-hover"
                                        >
                                            <span
                                                className={cn(
                                                    "truncate",
                                                    tool !== undefined &&
                                                        "font-mono font-medium"
                                                )}
                                            >
                                                {item.label}
                                                {tool !== undefined &&
                                                    tool.arguments.length >
                                                        0 && (
                                                        <span className="font-normal text-ink-3">
                                                            {" "}
                                                            {tool.arguments
                                                                .map(
                                                                    (
                                                                        argument
                                                                    ) =>
                                                                        argument.required
                                                                            ? `<${argument.name}>`
                                                                            : `[${argument.name}]`
                                                                )
                                                                .join(" ")}
                                                        </span>
                                                    )}
                                            </span>
                                            {tool !== undefined &&
                                                tool.description !== "" && (
                                                    <span className="truncate text-xs text-ink-3">
                                                        {
                                                            tool.description.split(
                                                                "\n"
                                                            )[0]
                                                        }
                                                    </span>
                                                )}
                                        </TriggerMenuItem>
                                    );
                                };

                                // The work of `@` is one list; the tools of `/` stand under what the Policy does.
                                if (
                                    !listed.some((item) =>
                                        named.has(item.value)
                                    )
                                )
                                    return listed.map(row);

                                return GROUPS.flatMap((group) => {
                                    const inside = listed.filter((item) =>
                                        group.tiers.some(
                                            (each) =>
                                                each ===
                                                named.get(item.value)?.tier
                                        )
                                    );

                                    return inside.length === 0
                                        ? []
                                        : [
                                              <div
                                                  key={group.id}
                                                  role="presentation"
                                                  className="px-2 pt-1.5 pb-0.5 text-xs text-ink-3"
                                              >
                                                  {group.label}
                                              </div>,
                                              ...inside.map(row),
                                          ];
                                });
                            }}
                        </TriggerMenuList>
                    </TriggerMenuContent>
                </TriggerMenu>
            </TokenInput>
            <div className="mt-1.5 min-h-4 px-1 text-xs text-ink-3">
                {problem !== undefined ? (
                    <span role="alert" className="text-fault">
                        {problem}
                    </span>
                ) : tier !== undefined && call !== undefined ? (
                    <span>
                        <code className="font-mono text-ink-2">
                            {call.tool}
                        </code>
                        : {tierWords(tier).sentence.replace(/^it /, "it ")}
                    </span>
                ) : (
                    hint
                )}
            </div>
        </div>
    );
};
