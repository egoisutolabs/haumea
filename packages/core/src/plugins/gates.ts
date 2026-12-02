// The plugins' hooks as the gates of a guarded tool call. Each hook is the operator's code: one that breaks before
// a call refuses the call (fail closed), and one that breaks after a call is logged.
import { Effect, Predicate, Result } from "effect";
import type { ToolOutput } from "../agent/tool.ts";
import {
    GateObjection,
    ticketFacts,
    type CallGates,
    type GatedCall,
} from "../executor/tool/gates.ts";
import type { LoadedPlugin } from "./loaded.ts";
import type {
    Confirmation,
    Denial,
    PluginHooks,
    ToolCallEvent,
} from "./hooks.ts";
import type { Redactor } from "./redact.ts";
import { redactorOf } from "./redact/registry.ts";
import { ran } from "./work.ts";

/** How long one hook may take, in seconds. */
const HOOK_DEADLINE = 10;

/** One plugin's hooks, with the plugin's name and the redactor of its texts. */
interface HookEntry {
    readonly plugin: string;
    readonly hook: PluginHooks;
    readonly redact: Redactor;
    readonly onWrongAnswer: (message: string) => void;
}

/** The answers a `toolCall` hook may give, as every message about a wrong one names them. */
export const HOOK_ANSWERS =
    'A toolCall hook answers nothing (the call goes on), { deny: "why" } or { confirm: "why" }.';

/**
 * The gates of the loaded plugins, asked in the order of the plugins. `onWrongAnswer` is told when a hook gave an
 * answer that is none of the three it may give: the call is refused all the same, and a test fails on it.
 */
export const pluginGates = (
    plugins: ReadonlyArray<LoadedPlugin>,
    onWrongAnswer: (message: string) => void = () => undefined
): CallGates => {
    const hooks: ReadonlyArray<HookEntry> = plugins.flatMap((plugin) =>
        plugin.hooks.map((hook) => ({
            plugin: plugin.name,
            hook,
            redact: redactorOf(plugin),
            onWrongAnswer,
        }))
    );

    return {
        before: (call) =>
            Effect.gen(function* () {
                let confirm: GateObjection | undefined;

                for (const entry of hooks) {
                    const objection = yield* askToolCallHook(entry, call);

                    // The first refusal holds.
                    if (objection?._tag === "Refuse") return objection;

                    // A wish for a person's approval waits: a later plugin can still refuse.
                    confirm ??= objection;
                }

                return confirm;
            }),
        after: (call, output) =>
            Effect.forEach(
                hooks,
                (entry) => tellToolResultHook(entry, call, output),
                { discard: true }
            ),
    };
};

/** Ask one plugin's `toolCall` hook. A hook that breaks or is late refuses the call. */
const askToolCallHook = (entry: HookEntry, call: GatedCall) =>
    Effect.gen(function* () {
        const { plugin, redact } = entry;
        const check = entry.hook.toolCall;

        if (check === undefined) return undefined;

        const answer = yield* Effect.result(
            ran(() => check(eventOf(call)), HOOK_DEADLINE)
        );

        // Fail closed: the agent reads that a check broke, and a person reads the cause in the log.
        if (Result.isFailure(answer)) {
            yield* Effect.logError("a plugin's toolCall hook failed", {
                plugin,
                tool: call.tool,
                error: redact(String(answer.failure.cause)),
            });

            return GateObjection.Refuse({
                why: `A check of the plugin ${plugin} failed, so ${call.tool} does not run. Report blocked and say so.`,
            });
        }

        const wrong = wrongAnswer(answer.success);

        // An answer that is none of the three is a hook that is wrong: as a check that broke, it refuses.
        if (wrong !== undefined) {
            const message = `The toolCall hook of the plugin ${plugin} answered ${wrong}. ${HOOK_ANSWERS}`;

            yield* Effect.logError(
                "a plugin's toolCall hook gave a wrong answer",
                {
                    plugin,
                    tool: call.tool,
                    error: message,
                }
            );
            entry.onWrongAnswer(message);

            return GateObjection.Refuse({
                why: `A check of the plugin ${plugin} answered neither deny nor confirm, so ${call.tool} does not run. ${HOOK_ANSWERS} Report blocked and say so.`,
            });
        }

        const objection = objectionOf(plugin, answer.success);

        return objection === undefined
            ? undefined
            : { ...objection, why: redact(objection.why) };
    });

/** Tell one plugin's `toolResult` hook that the call ran. A hook that breaks changes nothing: it is logged. */
const tellToolResultHook = (
    entry: HookEntry,
    call: GatedCall,
    output: ToolOutput
) =>
    Effect.gen(function* () {
        const notice = entry.hook.toolResult;

        if (notice === undefined) return;

        const told = yield* Effect.result(
            ran(
                () =>
                    notice({
                        ...eventOf(call),
                        result: { text: output.text, isError: output.isError },
                    }),
                HOOK_DEADLINE
            )
        );

        if (Result.isFailure(told))
            yield* Effect.logWarning("a plugin's toolResult hook failed", {
                plugin: entry.plugin,
                tool: call.tool,
                error: entry.redact(String(told.failure.cause)),
            });
    });

/** What a hook answered, in words, when it is none of the answers it may give. Nothing for a right answer. */
const wrongAnswer = (
    answer: Denial | Confirmation | void
): string | undefined => {
    if (answer === undefined) return undefined;

    if (!Predicate.isObject(answer))
        return `${answer === null ? "null" : typeof answer}, which is no answer`;

    const keys = Object.keys(answer);
    const [key] = keys;

    if (keys.length !== 1 || (key !== "deny" && key !== "confirm"))
        return `an object with ${keys.length === 0 ? "no key" : `the keys ${keys.join(", ")}`}`;

    const reason = Predicate.hasProperty(answer, key) ? answer[key] : undefined;

    return Predicate.isString(reason)
        ? undefined
        : `{ ${key} } with a reason that is not a text`;
};

/** A checked answer of a hook as a gate's objection, or nothing. */
const objectionOf = (
    plugin: string,
    answer: Denial | Confirmation | void
): GateObjection | undefined => {
    if (answer === undefined) return undefined;

    return "deny" in answer
        ? GateObjection.Refuse({
              why: `The plugin ${plugin} refused the call: ${answer.deny}`,
          })
        : GateObjection.Confirm({ why: `${plugin}: ${answer.confirm}` });
};

// Each hook gets its own deep copy of the arguments. A hook can then not change what runs, or what the Approval
// card shows, by writing to the object: not at once, and not later while a person is asked.
const eventOf = (call: GatedCall): ToolCallEvent => ({
    ticket: ticketFacts(call.ticket),
    call: {
        id: call.callId,
        tool: call.tool,
        args: structuredClone(call.args),
    },
    tier: call.tier,
    purpose: call.purpose ?? "call",
});
