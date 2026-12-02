// The tool calls of a piece of work as a person reads them in Ask: each call one step with its input, its
// output, what came of it, the message it followed and what the agent said before it. A call that did not answer
// is told apart by why: the Policy refused it, a person denied it, its arguments did not fit, the tool ran and
// failed, its Approval was lost, or its work ended first. Nothing here changes a record.
import { Option, Predicate } from "effect";
import type { Prompt } from "effect/ai";
import type { CallIntent } from "../../agent/journal.ts";
import { decodeArgs, invalidArguments } from "../../agent/loop.ts";
import { HOST_TOOL_PREFIX, type ToolArgs } from "../../agent/tool.ts";
import type { ApprovalRecord } from "../../core/approval-log.ts";
import type { PolicyConfig } from "../../core/policy/config.ts";
import { toolRule } from "../../core/policy/tools.ts";
import { argumentFacts } from "../../executor/guard.ts";

/** The most characters of an input or an output in one answer. */
const TEXT_CHARS = 6000;

const cut = (text: string): string =>
    text.length <= TEXT_CHARS
        ? text
        : `${text.slice(0, TEXT_CHARS)}… (${text.length} characters)`;

/**
 * What came of a call. `running`: no answer yet. `waiting`: a person must approve it first. `done`: the tool
 * answered. `failed`: the tool ran and answered an error. `refused`: the Policy or the host did not let it run.
 * `denied`: a person said no, or nobody answered in time. `invalid`: its arguments did not fit, so it did not run.
 */
export type StepState =
    | "running"
    | "waiting"
    | "done"
    | "failed"
    | "refused"
    | "denied"
    | "invalid"
    /** The Approval it waited for ended with no answer (a restart, the end of its run): it did not run. */
    | "lapsed"
    /** Its work ended before it had an answer, and it never began: it did not run. */
    | "dropped";

/** One tool call of a piece of work. */
export interface CallStep {
    /** The id of the call. */
    readonly id: string;
    readonly tool: string;
    /** The arguments as JSON. */
    readonly input: string;
    /** What the tool or the host answered. Absent while the call has no answer. */
    readonly output?: string;
    readonly state: StepState;
    /** Why a call did not run, as a sentence for a person. Only `refused`, `denied` and `invalid` have one. */
    readonly said?: string;
    /** The argument that did not fit, when the answer names one. */
    readonly field?: string;
    /** The Policy's tool permissions decide this: the page links to them. */
    readonly policy?: boolean;
    /** The id of the message the call followed: the newest Input the agent had read when it made the call. */
    readonly messageId?: string | undefined;
    /** What the agent wrote before the call, in the same turn: its own reason, when it gave one. */
    readonly why?: string | undefined;
}

/** What the records know about one call, next to its result. */
export interface CallFacts {
    /** The call began to run: the Journal holds its intent. */
    readonly intent: CallIntent | undefined;
    /** The Approval the call asked for, when it asked for one. */
    readonly approval: ApprovalRecord | undefined;
}

// A tool of a plugin or of a tool server says this about arguments that do not fit its schema.
const NOT_VALID = /^The arguments of \S+ are not valid: /;

// A schema failure names the place of the first mistake as `at ["name"]`.
const FIELD = /at \["([^"\]]+)"\]/;

/**
 * Why the call did not run. When the Policy as it is now does not let it, the sentence names the tool permission
 * and `policy` is set. When the Policy allows it now, the host's own reason stands: a gate's, a Mandate that
 * ended, a restart that cut the call.
 */
const refusal = (
    policy: PolicyConfig,
    tool: string,
    args: ToolArgs,
    answered: string
): Pick<CallStep, "said" | "policy"> => {
    const rule = toolRule(policy, { tool, args: argumentFacts(args) });

    if (rule === undefined)
        return {
            said: `No tool permission of the Policy names ${tool}, so haumea may not call it. Add one to let it run.`,
            policy: true,
        };

    if (rule.tier === "deny")
        return {
            said: `Tool permission ${policy.tools.indexOf(rule) + 1} of the Policy (${rule.tool}) denies this call.`,
            policy: true,
        };

    return { said: answered };
};

/** What a person reads for a call whose Approval ended with no answer. */
export const LAPSED =
    "This call waited for an approval when haumea restarted, or when the agent's run ended. The wait was lost, so the call did not run. The agent can ask again.";

/** What a person reads for a call that has no answer in work that ended. */
export const DROPPED = "It did not run: the work ended first.";

// The header the host writes above each Input it gives an agent: `[person Ada, message teams:42]`.
const INPUT = /^\[(?:context, )?(?:person|event) .*, message ([^\]]*)\]$/gm;

/** The most characters of what the agent said before a call. */
const WHY_CHARS = 600;

// A note of the host (a person's fact, a changed Policy, a status request) is an Input too, with an id of this
// form. It is no message of the conversation: a call still belongs to the message before it.
const NOTE = /^note:/;

/** The id of the newest message in a user message of a transcript, when the host named one. A note is none. */
const inputOf = (message: Prompt.Message): string | undefined =>
    message.role !== "user"
        ? undefined
        : message.content
              .flatMap((part) =>
                  part.type === "text"
                      ? [...part.text.matchAll(INPUT)].flatMap((found) =>
                            found[1] === undefined || NOTE.test(found[1])
                                ? []
                                : [found[1]]
                        )
                      : []
              )
              .at(-1);

/** The id of the newest Input an agent read in this transcript: the message its latest words answer. */
export const lastInput = (
    transcript: ReadonlyArray<Prompt.Message>
): string | undefined =>
    transcript.flatMap((message) => inputOf(message) ?? []).at(-1);

/**
 * What came of a call that answered a failure. A call with no intent never began: its arguments were not one
 * JSON object, a person denied it, or the Policy or a gate refused it. A call with an intent ran.
 */
const failure = (
    policy: PolicyConfig,
    call: { readonly name: string; readonly args: ToolArgs },
    answered: string,
    facts: CallFacts
): Pick<CallStep, "state" | "said" | "field" | "policy"> => {
    if (answered === invalidArguments(call.name) || NOT_VALID.test(answered)) {
        const field = FIELD.exec(answered)?.[1];

        return field === undefined
            ? {
                  state: "invalid",
                  said: `The arguments did not fit ${call.name}, so it did not run.`,
              }
            : {
                  state: "invalid",
                  said: `The argument ${field} did not fit ${call.name}, so it did not run.`,
                  field,
              };
    }

    if (facts.intent !== undefined) return { state: "failed" };

    if (facts.approval?.state === "deny")
        return { state: "denied", said: "A person denied this call." };

    if (facts.approval?.state === "expired")
        return { state: "denied", said: "Nobody approved this call in time." };

    if (facts.approval?.state === "superseded")
        return { state: "lapsed", said: LAPSED };

    return {
        state: "refused",
        ...refusal(policy, call.name, call.args, answered),
    };
};

/**
 * The steps of a transcript, in the order of the calls. The host's own tools (`haumea_report` and the like) are
 * no steps: what they record shows as messages. `factsOf` answers what the records know about a call.
 */
export const callSteps = (
    transcript: ReadonlyArray<Prompt.Message>,
    policy: PolicyConfig,
    factsOf: (callId: string) => CallFacts,
    /** The work ended: a call with no answer does not run any more. */
    ended = false
): ReadonlyArray<CallStep> => {
    // The newest Input before each message of the transcript.
    let current: string | undefined;

    const followed = transcript.map((message) => {
        current = inputOf(message) ?? current;

        return current;
    });

    const results = new Map(
        transcript.flatMap((message) =>
            message.role === "tool"
                ? message.content.flatMap((part) =>
                      part.type === "tool-result"
                          ? [[part.id, part] as const]
                          : []
                  )
                : []
        )
    );

    return transcript.flatMap((message, index) => {
        if (message.role !== "assistant") return [];

        const messageId = followed[index];

        const spoken = message.content
            .flatMap((part) => (part.type === "text" ? [part.text] : []))
            .join("\n")
            .trim();

        return message.content.flatMap((part): ReadonlyArray<CallStep> => {
            if (
                part.type !== "tool-call" ||
                part.name.startsWith(HOST_TOOL_PREFIX)
            )
                return [];

            const step = {
                id: part.id,
                tool: part.name,
                input: cut(JSON.stringify(part.params)),
                messageId,
                why: spoken === "" ? undefined : spoken.slice(0, WHY_CHARS),
            };

            const result = results.get(part.id);
            const facts = factsOf(part.id);

            if (result === undefined) {
                if (facts.approval?.state === "pending")
                    return [{ ...step, state: "waiting" }];

                // A call that began is not known to have ended: its row says so (`unknown`, in the
                // Ticket's page). One that never began in work that ended did not run.
                return ended && facts.intent === undefined
                    ? [{ ...step, state: "dropped", said: DROPPED }]
                    : [{ ...step, state: "running" }];
            }

            // The host's own first line (`[call <id>]`) pairs a result with its call for the agent.
            const output = (
                Predicate.isString(result.result)
                    ? result.result
                    : JSON.stringify(result.result)
            ).replace(/^\[call [^\]]*\]\n/, "");

            const called = {
                name: part.name,
                // Arguments that are not one JSON object never ran: the tier check reads none.
                args: Option.getOrElse(
                    decodeArgs(part.params),
                    (): ToolArgs => ({})
                ),
            };

            return [
                result.isFailure
                    ? {
                          ...step,
                          output: cut(output),
                          ...failure(policy, called, output, facts),
                      }
                    : { ...step, output: cut(output), state: "done" },
            ];
        });
    });
};

/** One model turn of a transcript: the message it followed, what the agent wrote, and the calls it made. */
export interface Turn {
    /** The turn's place among the turns of the transcript, from 1. */
    readonly number: number;
    readonly messageId?: string | undefined;
    /** What the agent wrote in the turn, cut. */
    readonly said: string;
    /** The ids of its calls of tools that are not the host's. */
    readonly callIds: ReadonlyArray<string>;
    /** The host's own tools it called, such as `haumea_report`. */
    readonly host: ReadonlyArray<string>;
}

/** The model turns of a transcript, in their order. */
export const turnsOf = (
    transcript: ReadonlyArray<Prompt.Message>
): ReadonlyArray<Turn> => {
    let current: string | undefined;
    let number = 0;

    return transcript.flatMap((message): Turn[] => {
        current = inputOf(message) ?? current;

        if (message.role !== "assistant") return [];

        number += 1;

        const calls = message.content.flatMap((part) =>
            part.type === "tool-call" ? [part] : []
        );

        return [
            {
                number,
                messageId: current,
                said: message.content
                    .flatMap((part) =>
                        part.type === "text" ? [part.text] : []
                    )
                    .join("\n")
                    .trim()
                    .slice(0, WHY_CHARS),
                callIds: calls
                    .filter((part) => !part.name.startsWith(HOST_TOOL_PREFIX))
                    .map((part) => part.id),
                host: calls
                    .filter((part) => part.name.startsWith(HOST_TOOL_PREFIX))
                    .map((part) => part.name),
            },
        ];
    });
};

/** The id of the Approval a call asks for (`requestApproval` of the tool guard). */
export const approvalIdOf = (ticketId: string, callId: string): string =>
    `${ticketId}:${callId}`;

/** The ids of the calls in a transcript that are no host tool's. */
export const callIds = (
    transcript: ReadonlyArray<Prompt.Message>
): ReadonlyArray<string> =>
    transcript.flatMap((message) =>
        message.role === "assistant"
            ? message.content.flatMap((part) =>
                  part.type === "tool-call" &&
                  !part.name.startsWith(HOST_TOOL_PREFIX)
                      ? [part.id]
                      : []
              )
            : []
    );
