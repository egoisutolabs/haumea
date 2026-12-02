// Exercise plugin tools, refusal hooks, commands and activity hooks without an agent, a Store or a CLI process,
// and test tool rules and plugin gates without a model or an Engine.
import { Effect } from "effect";
import type { ActivityEntry } from "../../admin/activity.ts";
import type { ToolArgs, ToolOutput } from "../../agent/tool.ts";
import type { PolicyConfig, ToolTier } from "../../core/policy/config.ts";
import { toolRule } from "../../core/policy/tools.ts";
import { argumentFacts } from "../../executor/guard.ts";
import { activityNotice } from "../activity/notify.ts";
import type { CommandContext } from "../command.ts";
import type { LoadedPlugin } from "../loaded.ts";
import { pluginGates } from "../gates.ts";
import type { ToolCallEvent } from "../hooks.ts";
import { type StandInTool, standIns, toolNames } from "./stand-in.ts";
import { commandRedactorOf } from "../redact/registry.ts";
import { joinRedactors, pluginRedactor } from "../redact.ts";
import { ran } from "../work.ts";
import { checkedToolRules } from "./policy.ts";

/** The Ticket a call has in a test that names none. */
const TEST_TICKET = { id: "test-ticket", title: "A test", source: "test" };

/**
 * Call a tool directly for a unit test: the answer is the result the agent would read. It runs in the caller's
 * fiber, with the caller's Clock and scope. This does not test Policy authorization or durable execution.
 */
export const toolCalled = (
    plugin: LoadedPlugin,
    name: string,
    args: ToolArgs,
    id = "test-call"
): Effect.Effect<ToolOutput> =>
    Effect.suspend(() => {
        const tool = plugin.tools.find((entry) => entry.name === name);

        if (tool === undefined)
            throw new Error(`Plugin ${plugin.name} has no tool ${name}.`);

        return tool.run(args, { id, ticket: TEST_TICKET });
    });

/** One plugin, or several that are loaded together as in a real setup. */
export type TestedPlugins = LoadedPlugin | ReadonlyArray<LoadedPlugin>;

const listOf = (plugins: TestedPlugins): ReadonlyArray<LoadedPlugin> =>
    [plugins].flat();

/** A tool call as a test gives it to the hooks. The Ticket's `source` may be left out: it is then `test`. */
export interface ToolCallInput extends Omit<
    ToolCallEvent,
    "ticket" | "purpose"
> {
    readonly ticket: {
        readonly id: string;
        readonly title: string;
        readonly source?: string;
    };
    /** Why the hooks are asked. The default is `call`: the agent made the call. */
    readonly purpose?: ToolCallEvent["purpose"];
}

/** What the hooks said of a call: nothing, a refusal, or that a person must approve it. */
export type HookVerdict =
    | undefined
    | { readonly deny: string }
    | { readonly confirm: string };

/**
 * Ask the hooks of the plugins in order, as the host does before a call. The answer is `undefined` when no hook
 * objects, `{ deny }` with the refusal as the agent reads it, or `{ confirm }` with the reason as the person
 * reads it on the Approval. A hook that breaks gives `{ deny }`: a check that broke refuses. A hook that answers
 * none of the three forms is a defect, with the forms it may answer. Nothing here grants authority. The hooks
 * run in the caller's fiber.
 */
export const hooksAsked = (
    plugins: TestedPlugins,
    event: ToolCallInput
): Effect.Effect<HookVerdict> =>
    Effect.gen(function* () {
        const wrong: Array<string> = [];

        const objection = yield* pluginGates(
            listOf(plugins),
            (message) => void wrong.push(message)
        ).before(gatedOf(event));

        const [first] = wrong;

        if (first !== undefined) throw new Error(first);

        if (objection === undefined) return undefined;

        return objection._tag === "Refuse"
            ? { deny: objection.why }
            : { confirm: objection.why };
    });

/** The call as the gates take it. The Ticket's Source is in its first channel. */
const gatedOf = (event: ToolCallInput) => ({
    ticket: {
        id: event.ticket.id,
        title: event.ticket.title,
        channels: [{ source: event.ticket.source ?? "test", address: "" }],
    },
    callId: event.call.id,
    tool: event.call.tool,
    args: event.call.args,
    tier: event.tier,
    purpose: event.purpose ?? "call",
});

/**
 * Run a command with explicit test context and collect the text it prints. A command that fails is the Effect's
 * failure. What the command says and the message of its failure are redacted as the `haumea` command redacts
 * them: for the `secrets` that the test gave to `loadPlugin`, and for the stored secrets of `context.secrets`,
 * by their names. The command runs in the caller's fiber.
 */
export const commandRun = (
    plugin: LoadedPlugin,
    name: string,
    words: ReadonlyArray<string> = [],
    context: Partial<Omit<CommandContext, "say">> = {}
): Effect.Effect<ReadonlyArray<string>, Error> => {
    const command = plugin.commands.find((entry) => entry.name === name);

    if (command === undefined)
        return Effect.fail(
            new Error(`Plugin ${plugin.name} has no command ${name}.`)
        );

    const redact = joinRedactors([
        commandRedactorOf(plugin),
        pluginRedactor(
            Object.entries(context.secrets ?? {}).flatMap(([secret, value]) =>
                value === undefined ? [] : [{ name: secret, value }]
            )
        ),
    ]);

    const lines: Array<string> = [];

    return ran(() =>
        command.run(words, {
            // A test gives what its command reads: by default no secret, and no Source in the config.
            env: {},
            cwd: ".",
            config: "haumea.json",
            secrets: {},
            settings: () => undefined,
            ...context,
            say: (line) => void lines.push(redact(line)),
        })
    ).pipe(
        Effect.as(lines),
        Effect.mapError((failure) => {
            const error =
                failure.cause instanceof Error
                    ? failure.cause
                    : new Error(String(failure.cause));

            // An error without a secret is given as it is, so a test can still check its class.
            return redact(error.message) === error.message
                ? error
                : new Error(redact(error.message));
        })
    );
};

// Exercise activity hooks without a Store or a serving process.

/** Notify one plugin with the serving feed's timeout and failure handling. */
export const activityNotified = (
    plugin: LoadedPlugin,
    entry: ActivityEntry
): Effect.Effect<void> => activityNotice([plugin], entry);

// Test tool rules and plugin gates without a model or an Engine.

/** The tool rules and call to exercise. Hooks run by default. */
export interface GuardToolCall {
    readonly policy: Pick<PolicyConfig, "tools">;
    readonly tool: string;
    readonly args: ToolArgs;
    /** Set false to test only the rules and tool. */
    readonly hooks?: boolean;
    /**
     * Tools that stand in for ones no loaded plugin has, such as a tool of a tool server: each has a name and a
     * canned answer. A hook-only plugin is tested against them.
     */
    readonly tools?: ReadonlyArray<StandInTool>;
}

/** The tier the call ends with, any hook refusal, and the output only when the tool ran. */
export interface GuardToolResult {
    /** The Policy's tier, or `confirm` when a hook asked for a person. */
    readonly tier: ToolTier;
    readonly refusal?: string;
    /** Why a hook wants a person to approve the call. */
    readonly confirm?: string;
    readonly output?: ToolOutput;
}

/**
 * Match the real Policy tool rules, ask the hooks of every plugin, and run only a read or auto call they do not
 * refuse. Give one plugin, or several that work together (a guard and the plugin whose tool it guards), and
 * `tools` for stand-ins. The rules are checked as the config checks them: a tier that does not exist rejects. No
 * matching rule means deny. A confirm call reaches hooks but does not run.
 * This does not check the Mandate, Approvals, or the Journal. It runs no model or Engine. The hooks and the tool
 * run in the caller's fiber.
 */
export const callGuarded = (
    plugins: TestedPlugins,
    call: GuardToolCall
): Effect.Effect<GuardToolResult> =>
    Effect.suspend(() => guarded(plugins, call));

const guarded = (
    plugins: TestedPlugins,
    call: GuardToolCall
): Effect.Effect<GuardToolResult> => {
    const real = listOf(plugins);
    const all = [...real, ...standIns(call.tools, real)];

    const tool = all
        .flatMap((plugin) => plugin.tools)
        .find((entry) => entry.name === call.tool);

    if (tool === undefined)
        throw new Error(
            `No plugin of this test has the tool ${call.tool}. The tools here: ${toolNames(all)}. Give the plugin that owns it in the list of plugins, or a stand-in: tools: [{ name: "${call.tool}" }].`
        );

    // A tier that does not exist stops the test here: the host's config refuses it too.
    const tools = checkedToolRules(call.policy);

    const tier =
        toolRule(
            { mode: "off", rules: [], sources: {}, tools },
            { tool: call.tool, args: argumentFacts(call.args) }
        )?.tier ?? "deny";

    if (tier === "deny") return Effect.succeed({ tier });

    const wrong: Array<string> = [];

    const gates = pluginGates(
        call.hooks === false ? [] : all,
        (message) => void wrong.push(message)
    );

    const event = {
        ticket: {
            id: TEST_TICKET.id,
            title: "Test tool rules",
            channels: [{ source: TEST_TICKET.source, address: "" }],
        },
        callId: "test-call",
        tool: call.tool,
        args: call.args,
        tier,
    };

    return Effect.gen(function* () {
        const objection = yield* gates.before(event);
        const [first] = wrong;

        // A hook that answers none of its three forms is a mistake of the plugin: the test fails on it.
        if (first !== undefined) throw new Error(first);

        if (objection?._tag === "Refuse")
            return { tier, refusal: objection.why };

        if (objection?._tag === "Confirm")
            return { tier: "confirm" as const, confirm: objection.why };

        if (tier === "confirm") return { tier };

        const output = yield* tool.run(call.args, {
            id: event.callId,
            ticket: { ...TEST_TICKET, title: event.ticket.title },
        });

        yield* gates.after(event, output);

        return { tier, output };
    });
};
