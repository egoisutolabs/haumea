// A tool that a plugin gives to the agents, as the host holds it: `haumea.tool` declares it (`declared/tool.ts`)
// and binds its Effects to the plugin's host; this file makes the tool of the agent loop from the bound form. It
// joins the Toolbox next to the tools of the tool servers, so the tool guard decides each call of it: a plugin
// tool has no tier of its own.
import { Effect, Predicate, Result, Schema } from "effect";
import {
    type AgentTool,
    errorOutput,
    HOST_TOOL_PREFIX,
    textOutput,
    type TicketFacts,
    type ToolArgs,
    type ToolCallRef,
} from "../agent/tool.ts";
import {
    jsonSchemaFault,
    jsonValueFault,
    type PlainJsonSchema,
} from "./json-schema.ts";
import { PluginRedactor } from "./redact.ts";
import {
    NotAnEffect,
    PluginDeadline,
    PluginFailure,
    ran,
    type Work,
} from "./work.ts";

/** What a plugin tool answers: a text, or a text with what the host must know about the call. */
export type PluginToolAnswer =
    | string
    | {
          readonly text: string;
          /** The call failed, and it changed nothing. */
          readonly isError?: boolean;
          /** The call may have had its effect, and the tool cannot tell: a person checks it. It counts as failed. */
          readonly unknownOutcome?: boolean;
          /**
           * Structured content for a person who reads the Ticket's history: any JSON value of at most
           * `MAX_TOOL_DATA` characters as JSON. The model reads `text` only.
           */
          readonly data?: Schema.Json;
      };

/** The most characters of a tool answer's `data`, written as JSON. A larger one is dropped, with a warning. */
export const MAX_TOOL_DATA = 20_000;

/** What `run` and `reconcile` get about the call, next to its arguments. */
export interface PluginToolCall {
    /** The id of the call. It stays the same when a cut call is looked up again: use it as an idempotency key. */
    readonly id: string;
    /** The Ticket the call is made for: facts to read, such as a key for the tool's own records. */
    readonly ticket: TicketFacts;
    /**
     * Show one line to a person who watches the Ticket, such as "3 of 10 hosts done". The newest line replaces
     * the one before. It is a preview in memory: it is never stored, and nothing reads it but a person.
     */
    readonly progress: (text: string) => void;
}

/** A plugin tool with its Effects bound to the plugin's host. The Policy owns permission to call it. */
export interface BoundTool<A> {
    /** The name the model calls and the Policy's tool rules match. Lower case, digits and `_`. */
    readonly name: string;
    readonly description: string;
    /**
     * The arguments: `haumea.args({ ... })`, a Schema, or a plain JSON Schema object of the subset the host
     * checks (`json-schema.ts`). The model gets the JSON Schema.
     */
    readonly parameters: Schema.Codec<A, Schema.Json> | PlainJsonSchema;
    /** The tool's own claim that it only reads. A hint: the tier of a call is the Policy's. */
    readonly readOnly?: boolean;
    /** Seconds before the call has an unknown outcome. Defaults to 120. */
    readonly timeoutSeconds?: number;
    /** Only read whether this call happened. A failure or no answer leaves its outcome unknown. */
    readonly reconcile?: (
        args: A,
        call: PluginToolCall
    ) => Work<"done" | "not done" | undefined>;
    /**
     * Run the call. The work answers the text for the model. Work that fails is a call with an unknown outcome:
     * it answers `isError` for a failure that changed nothing. The host interrupts it at the deadline.
     */
    readonly run: (args: A, call: PluginToolCall) => Work<PluginToolAnswer>;
}

const NAME = /^[a-z][a-z0-9_]{0,62}$/;

/** Why a plugin tool cannot have this name, or nothing. */
export const toolNameProblem = (name: string): string | undefined => {
    if (!NAME.test(name))
        return `the tool name "${name}" must be lower case letters, digits and "_", start with a letter, and have at most 63 characters`;

    return name.startsWith(HOST_TOOL_PREFIX)
        ? `the tool name "${name}" starts with "${HOST_TOOL_PREFIX}", which is for haumea's own tools`
        : undefined;
};

/**
 * What `haumea.tool` answers for a definition without a name. It cannot run. `partProblem` finds it in a plugin's
 * `tools` and refuses the plugin with the tool's place in that list.
 */
export const UNNAMED_TOOL: AgentTool = {
    name: "",
    description: "",
    parameters: {},
    readOnlyHint: false,
    run: () => Effect.succeed(errorOutput("This tool has no name.")),
};

/** Why a tool's definition cannot be used, or nothing. A plugin is often plain JavaScript: no compiler read it. */
const definitionFault = <A>(tool: BoundTool<A>): string | undefined => {
    if (!Predicate.isString(tool.description))
        return `the tool ${tool.name} needs the text \`description\`: what the model reads to decide when to call it`;

    if (!Schema.isSchema(tool.parameters)) {
        // A plain JavaScript plugin can give anything here, whatever the type says.
        if (
            !Predicate.isObject(tool.parameters) ||
            Array.isArray(tool.parameters)
        )
            return `the tool ${tool.name} needs \`parameters\`: haumea.args({ ... }), a Schema such as haumea.Schema.Struct({}), or a plain JSON Schema object`;

        const fault = jsonSchemaFault(tool.parameters);

        if (fault !== undefined)
            return `the \`parameters\` of the tool ${tool.name} cannot be used: ${fault}`;
    }

    if (!Predicate.isFunction(tool.run))
        return `the tool ${tool.name} needs the function \`run\`, which returns an Effect`;

    if (tool.reconcile !== undefined && !Predicate.isFunction(tool.reconcile))
        return `the tool ${tool.name} needs a function for \`reconcile\`, which returns an Effect`;

    const timeoutSeconds = tool.timeoutSeconds ?? 120;

    return typeof timeoutSeconds !== "number" ||
        !Number.isFinite(timeoutSeconds * 1_000) ||
        timeoutSeconds <= 0
        ? `the tool ${tool.name} needs a positive finite timeoutSeconds`
        : undefined;
};

/**
 * Where the decoding of a call's arguments runs. A Schema is the plugin's: its filters and transformations are
 * the plugin's code, so `haumea.tool` gives the plugin's own fiber here. The default runs it where it is called.
 */
export type Decoding = <Decoded, E>(
    work: Effect.Effect<Decoded, E>
) => Effect.Effect<Decoded, E>;

const HERE: Decoding = (work) => work;

/** The JSON Schema the model gets, and the decoder of a call's arguments, for either form of `parameters`. */
const argumentsOf = <A>(tool: BoundTool<A>, decoding: Decoding) => {
    const given = tool.parameters;

    if (!Schema.isSchema(given))
        return {
            // The author wrote the JSON Schema: the model gets it as it is.
            parameters: given,
            decode: (args: ToolArgs) => {
                const fault = jsonValueFault(given, args);

                return fault === undefined
                    ? // SAFETY: a tool with a plain JSON Schema takes its arguments as the JSON they are.
                      Effect.succeed(args as A)
                    : Effect.fail(fault);
            },
        };

    const document = Schema.toJsonSchemaDocument(given);
    const decode = Schema.decodeUnknownEffect(given);

    // A Schema with a name, such as a `Schema.Class`, is only a reference into the definitions. The arguments
    // of a tool are an object: the definition itself goes to the top, so a model and `haumea tools` read the
    // fields there. The definitions stay for the references inside it.
    const reference = Predicate.isString(document.schema["$ref"])
        ? document.schema["$ref"].replace(/^#\/\$defs\//, "")
        : undefined;

    const named =
        reference !== undefined &&
        Object.hasOwn(document.definitions, reference)
            ? document.definitions[reference]
            : undefined;

    return {
        // SAFETY: a JSON Schema document is JSON; its type names each keyword, which the loop does not read.
        parameters: {
            ...(named ?? document.schema),
            $defs: document.definitions,
        } as AgentTool["parameters"],
        // The failure becomes its text in the same fiber: the host reads no object of the Schema.
        decode: (args: ToolArgs) =>
            decoding(Effect.mapError(decode(args), String)),
    };
};

/**
 * The tool of the agent loop for a plugin's tool. A definition with a missing part throws here, while the plugin
 * loads, and not at the first call an agent makes.
 */
export const pluginTool = <A>(
    tool: BoundTool<A>,
    decoding: Decoding = HERE
): AgentTool => {
    // Only the list of tools knows the place of a tool without a name: the check of the parts refuses it there.
    if (!Predicate.isString(tool.name) || tool.name === "") return UNNAMED_TOOL;

    const fault = definitionFault(tool);

    if (fault !== undefined) throw new TypeError(fault);

    const { parameters, decode } = argumentsOf(tool, decoding);

    return {
        name: tool.name,
        description: tool.description,
        parameters,
        readOnlyHint: tool.readOnly ?? false,
        ...pluginCalls(tool, tool.timeoutSeconds ?? 120, decode),
    };
};

const faults = new WeakMap<WeakKey, string>();

/**
 * Why the tool that `haumea.tool` answered cannot be used, or nothing. The check of the parts reads it for each
 * object in a plugin's `tools`: one that `haumea.tool` did not make has no fault here.
 */
export const toolFault = (tool: WeakKey): string | undefined =>
    faults.get(tool);

/**
 * As `pluginTool`, but a wrong definition does not throw. It answers a tool that cannot run and keeps the fault,
 * so the load can tell every fault of a plugin in one run and not only the first.
 */
export const checkedTool = <A>(
    tool: BoundTool<A>,
    written?: string,
    decoding: Decoding = HERE
): AgentTool => {
    try {
        const made = pluginTool(tool, decoding);

        // A fault of the functions as their author wrote them, which the bound form no longer shows.
        if (written !== undefined && made !== UNNAMED_TOOL)
            throw new TypeError(written);

        return made;
    } catch (error) {
        const broken: AgentTool = { ...UNNAMED_TOOL, name: String(tool.name) };

        faults.set(
            broken,
            error instanceof Error ? error.message : String(error)
        );

        return broken;
    }
};

/**
 * The agent loop's `run` and `reconcile` for a plugin tool: decode the arguments, call the plugin within the
 * deadline, and turn every way the call can go wrong into a result. The plugin's functions get no host services.
 */
export const pluginCalls = <A>(
    tool: BoundTool<A>,
    timeoutSeconds: number,
    decode: (args: ToolArgs) => Effect.Effect<A, string> = (args) =>
        Schema.isSchema(tool.parameters)
            ? Effect.mapError(
                  Schema.decodeUnknownEffect(tool.parameters)(args),
                  String
              )
            : // SAFETY: only `pluginTool` gives a tool with a plain JSON Schema, and it passes its own decoder.
              Effect.succeed(args as A)
): Pick<AgentTool, "run" | "reconcile"> => {
    const reconcile = tool.reconcile;

    const run: AgentTool["run"] = (args, call) =>
        Effect.gen(function* () {
            const decoded = yield* Effect.result(decode(args));

            if (Result.isFailure(decoded))
                return errorOutput(
                    `The arguments of ${tool.name} are not valid: ${decoded.failure}`
                );

            const answer = yield* Effect.result(
                ran(
                    () => tool.run(decoded.success, callOf(call)),
                    timeoutSeconds
                )
            );

            if (Result.isFailure(answer))
                return yield* brokenRun(
                    tool.name,
                    answer.failure,
                    timeoutSeconds
                );

            return yield* outputOf(tool.name, answer.success);
        });

    if (reconcile === undefined) return { run };

    return {
        run,
        reconcile: (args, call) =>
            Effect.gen(function* () {
                const answer = yield* Effect.result(
                    Effect.flatMap(
                        Effect.mapError(
                            decode(args),
                            (fault) => new PluginFailure(fault)
                        ),
                        (decoded) =>
                            ran(
                                () => reconcile(decoded, callOf(call)),
                                timeoutSeconds
                            )
                    )
                );

                if (Result.isFailure(answer)) {
                    yield* logFailure(
                        "warning",
                        "a plugin's reconciliation failed",
                        tool.name,
                        answer.failure
                    );

                    return undefined;
                }

                // An invalid JavaScript answer proves neither outcome.
                return answer.success === "done" ||
                    answer.success === "not done"
                    ? answer.success
                    : undefined;
            }),
    };
};

/** A call made outside a Ticket, such as a unit test's, has these facts. */
const NO_TICKET: TicketFacts = { id: "", title: "", source: "" };

/** What the plugin's function gets about the call. A progress line that nobody can read goes nowhere. */
const callOf = (call: ToolCallRef | undefined): PluginToolCall => ({
    id: call?.id ?? "",
    ticket: call?.ticket ?? NO_TICKET,
    progress: call?.progress ?? (() => undefined),
});

/**
 * The result of an answer. A plugin is often plain JavaScript, so `run` can answer what no type allows, such as
 * nothing at all: that is a failed call that says so, not a crash of the agent's run.
 */
const outputOf = (tool: string, answer: PluginToolAnswer) =>
    Effect.gen(function* () {
        if (Predicate.isString(answer)) return textOutput(answer);

        if (!Predicate.isObject(answer) || !Predicate.isString(answer.text)) {
            const text = `${tool} answered ${typeName(answer)}, not a text`;

            yield* Effect.logError("a plugin's tool answered no text", {
                tool,
                answered: typeName(answer),
            });

            return errorOutput(text);
        }

        const output =
            answer.unknownOutcome === true
                ? { ...errorOutput(answer.text), unknownOutcome: true }
                : answer.isError === true
                  ? errorOutput(answer.text)
                  : textOutput(answer.text);

        if (answer.data === undefined) return output;

        const size = dataSize(answer.data);

        if (size !== undefined && size <= MAX_TOOL_DATA)
            return { ...output, data: answer.data };

        // The call ran: its text stands. Only the structured content is dropped.
        yield* Effect.logWarning(
            "a plugin's tool answered data that is dropped",
            {
                tool,
                why:
                    size === undefined
                        ? "it is not JSON"
                        : `it has ${size} characters as JSON; the limit is ${MAX_TOOL_DATA}`,
            }
        );

        return output;
    });

/** The length of a value written as JSON, or nothing when it is not JSON all the way down. */
const dataSize = (value: Schema.Json): number | undefined =>
    isJson(value, 0) ? JSON.stringify(value).length : undefined;

/** The deepest nesting that data may have. A value that holds itself is deeper than any limit. */
const MAX_DATA_DEPTH = 64;

/**
 * Whether a value is JSON: a text, a finite number, true, false, null, or a list or a plain object of such
 * values. A plain JavaScript tool can answer a function or a date inside, which JSON would drop or change
 * without a word.
 */
const isJson = <Value>(value: Value, depth: number): boolean => {
    if (
        value === null ||
        Predicate.isString(value) ||
        Predicate.isBoolean(value)
    )
        return true;

    if (Predicate.isNumber(value)) return Number.isFinite(value);

    if (depth >= MAX_DATA_DEPTH) return false;

    if (Array.isArray(value))
        return value.every((item) => isJson(item, depth + 1));

    if (!Predicate.isObject(value)) return false;

    const prototype: object | null = Object.getPrototypeOf(value);

    return (
        (prototype === Object.prototype || prototype === null) &&
        Object.values(value).every((inner) => isJson(inner, depth + 1))
    );
};

/** The kind of a value, in a word an author knows: `undefined`, `null`, `array`, or what `typeof` says. */
const typeName = <Value>(value: Value): string => {
    if (value === null) return "null";

    return Array.isArray(value) ? "array" : typeof value;
};

/**
 * The result of a `run` that threw, rejected, failed or passed its deadline: the call may have had its effect.
 * A deadline is the host's own fact, and the agent can act on it. Any other cause is the plugin's text: it stays
 * in the log.
 */
const brokenRun = (
    tool: string,
    failure: PluginFailure,
    timeoutSeconds: number
) =>
    Effect.gen(function* () {
        yield* logFailure("error", "a plugin's tool failed", tool, failure);

        const text =
            failure instanceof PluginDeadline
                ? `${tool} did not answer in time. Deadline passed after ${timeoutSeconds} seconds; its outcome is unknown`
                : failure.cause instanceof NotAnEffect
                  ? // The host's own sentence about the plugin's code: it holds no text of the plugin.
                    `${tool} cannot run as it is written; its outcome is unknown. ${failure.cause.message}`
                  : `${tool} failed inside the plugin; its outcome is unknown; the cause is in haumea's log`;

        return { ...errorOutput(text), unknownOutcome: true };
    });

/** Log why a plugin's function failed, with the plugin's secrets removed from the cause. */
const logFailure = (
    level: "error" | "warning",
    message: string,
    tool: string,
    failure: Error
) =>
    Effect.gen(function* () {
        const redact = yield* PluginRedactor;

        const line = {
            tool,
            error: redact(
                String(
                    failure instanceof PluginFailure ? failure.cause : failure
                )
            ),
        };

        yield* level === "error"
            ? Effect.logError(message, line)
            : Effect.logWarning(message, line);
    });
