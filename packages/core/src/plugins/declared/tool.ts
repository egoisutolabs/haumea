// Owns `haumea.tool`: the declaration of a tool with the requirements its Effects have, and how each way a call
// ends becomes a tool result. A failure the tool declared is a result with the error's message and its tag: of a
// tool that only reads it changed nothing; of any other tool its outcome is unknown, unless the tool lists the
// error's tag in `changedNothing`. A defect, an interruption and a deadline are an unknown outcome (`../tool.ts`).
import { Clock, Context, Effect, Predicate, Schema } from "effect";
import type { AgentTool } from "../../agent/tool.ts";
import type { PlainJsonSchema } from "../json-schema.ts";
import { PluginRedactor } from "../redact.ts";
import {
    type BoundTool,
    checkedTool,
    type PluginToolAnswer,
    type PluginToolCall,
} from "../tool.ts";
import { asked, hostWork } from "../work.ts";
import type { Erased, PluginHost, RunOptions } from "./host.ts";
import { declared, isDeclared } from "./made.ts";
import { plain, written } from "./plain.ts";
import {
    type FailureOf,
    type Fitting,
    functionFault,
    type NeedsOf,
    type ReturnsEffect,
} from "./returns.ts";
import { CurrentTicket, ToolCall } from "./services.ts";

/**
 * A failure a tool declares: an error with a tag, most often a class of `Data.TaggedError`. The agent reads its
 * `message` as the result of a call that failed. Whether the call changed anything is the tool's to say
 * (`readOnly`, `changedNothing`); an error with `unknownOutcome: true` is an unknown outcome in every tool.
 */
export interface ToolFailure {
    readonly _tag: string;
    readonly message?: string;
    readonly unknownOutcome?: boolean;
}

/** What `run` must return, and what `reconcile` must return. */
type ToolRun = Effect.Effect<PluginToolAnswer, ToolFailure, Erased>;

type ToolLookup = Effect.Effect<
    "done" | "not done" | undefined,
    Erased,
    Erased
>;

/**
 * The check of `run`: nothing more for a `run` that returns the Effect a tool takes. For one that succeeds with
 * something else, or fails with an error that has no tag, a field that cannot be given: the compiler then names
 * the sentence and the type that does not fit.
 */
export type RunFits<Run> = [Run] extends [ToolRun]
    ? unknown
    : [Run] extends [Effect.Effect<infer A, infer E, Erased>]
      ? [A] extends [PluginToolAnswer]
          ? {
                readonly "A failure of `run` needs a `_tag`: make each error a class of Data.TaggedError, or catch it in `run`. This failure has none": Exclude<
                    E,
                    ToolFailure
                >;
            }
          : {
                readonly "`run` succeeds with a text, or with { text, isError, unknownOutcome, data }. This one succeeds with": A;
            }
      : ReturnsEffect<"run", Run, ToolRun>;

/** A tool as its author writes it. `Run` and `Looked` are what its two functions return. */
export interface ToolDefinition<
    A,
    Run,
    Looked,
    Tags extends string,
    Name extends string,
> {
    /** The name the model calls and the Policy's tool rules match. Lower case, digits and `_`. */
    readonly name: Name;
    readonly description: string;
    /** The arguments: a Schema, `haumea.args({ ... })`, or a plain JSON Schema object. `run` gets them decoded. */
    readonly parameters: Schema.Codec<A, Schema.Json> | PlainJsonSchema;
    /**
     * The tool's own claim that it only reads. A hint: the tier of a call is the Policy's. A failure of a tool
     * that only reads changed nothing.
     */
    readonly readOnly?: boolean;
    /**
     * The tags of the failures that prove the call changed nothing, such as `["NotFound", "Invalid"]`: the ones
     * raised before the write left this process, or by a system that refused it. A failure of any other tag, in
     * a tool that is not `readOnly`, is a call with an unknown outcome: the host records it for a person, and
     * asks `reconcile` when the tool has one.
     */
    readonly changedNothing?: ReadonlyArray<Tags>;
    /** Seconds before the host interrupts the call, which then has an unknown outcome. Defaults to 120. */
    readonly timeoutSeconds?: number;
    /**
     * Run the call: an Effect of the text for the model. A failure of the error type is an error result. The
     * call's id, its Ticket and its progress line are the services `ToolCall` and `CurrentTicket`.
     */
    readonly run: (args: A) => Run;
    /** Only read whether this call happened: an Effect. A failure or no answer leaves its outcome unknown. */
    readonly reconcile?: (args: A) => Looked;
}

declare const Requirements: unique symbol;

declare const Types: unique symbol;

/**
 * A declared tool. `R` is what its `run` and `reconcile` still need: `haumea.plugin` accepts the tool only when
 * the plugin's Layer and haumea's own services give all of it. `Name`, `A` and `E` are the tool's name, its
 * decoded arguments and its failures, for a message of the compiler and for a typed run in a test.
 */
export interface DeclaredTool<
    out R,
    out Name extends string = string,
    in A = never,
    out E = ToolFailure,
> {
    readonly [Requirements]?: (_: never) => R;
    readonly [Types]?: {
        readonly args: (args: A) => void;
        readonly failure: (_: never) => E;
    };
    readonly _tag: "haumea/Tool";
    readonly name: Name;
}

/** The tag of a failure. */
type TagOf<E> = E extends { readonly _tag: infer Tag extends string }
    ? Tag
    : never;

/**
 * The check of `changedNothing`: the tool itself when every tag it lists is one the tool can fail with. For a tag
 * that is none, a value that is no tool: the compiler then names the sentence below and the tag, where the tool
 * is put into `tools`.
 */
export type KnownTags<E, Tags extends string, Tool> = [Tags] extends [TagOf<E>]
    ? Tool
    : {
          readonly "A tag in changedNothing is not the tag of a failure of this tool. Unknown": Exclude<
              Tags,
              TagOf<E>
          >;
      };

/**
 * What `haumea.tool` answers: the declared tool, or the sentence of the first check that the definition does not
 * pass, which the compiler shows where the tool is put into `tools`.
 */
export type Declared<
    A,
    Run,
    Looked,
    Tags extends string,
    Name extends string,
> = Fitting<
    RunFits<Run>,
    Fitting<
        ReturnsEffect<"reconcile", Looked, ToolLookup>,
        KnownTags<
            FailureOf<Run>,
            Tags,
            DeclaredTool<
                NeedsOf<Run> | NeedsOf<Looked>,
                Name,
                A,
                FailureOf<Run>
            >
        >
    >
>;

/** Whether an entry of `tools` is a declared tool. */
export const isDeclaredTool = <Entry>(
    tool: Entry
): tool is Entry & DeclaredTool<Erased> => isDeclared(tool, "haumea/Tool");

/** A bound tool while it is built: each field is added only when the author gave it. */
type Draft<T> = { -readonly [K in keyof T]: T[K] };

/** The Ticket of a typed run that a test makes outside a Ticket. */
const TEST_TICKET = { id: "test-ticket", title: "A test", source: "test" };

/** The services of one call: the call and its Ticket. */
const callContext = (
    tool: string,
    timeoutSeconds: number,
    call: PluginToolCall,
    now: number
) =>
    Context.make(ToolCall, {
        id: call.id,
        tool,
        timeoutSeconds,
        deadline: now + timeoutSeconds * 1_000,
        progress: (text) => Effect.sync(() => call.progress(text)),
    }).pipe(Context.add(CurrentTicket, call.ticket));

/** The tag of a failure without one: a plain text, a number, an `Error`, or nothing at all. */
export const UNTAGGED = "Unknown";

/**
 * The tag of a failure, as a text. A plugin in JavaScript can fail with anything, whatever the type says: a
 * failure without a `_tag` has the tag `Unknown`, so it is a failure "with any other tag" of the table.
 */
const tagOf = <Failure>(failure: Failure): string =>
    Predicate.hasProperty(failure, "_tag") &&
    Predicate.isString(failure._tag) &&
    failure._tag !== ""
        ? failure._tag
        : UNTAGGED;

/** A failure that is no text and no error, as a text: JSON when it has one, else what `String` says. */
const asText = <Failure>(failure: Failure): string => {
    if (failure === undefined || failure === null) return "";

    if (!Predicate.isObjectOrArray(failure)) return String(failure);

    try {
        return JSON.stringify(failure) ?? "";
    } catch {
        return "";
    }
};

/**
 * The text of a failure: the plugin's own words. Its message when it has one, else the failure itself when it is
 * a text, a number or an object, else its tag.
 */
const failureText = <Failure>(failure: Failure): string => {
    const message =
        Predicate.hasProperty(failure, "message") &&
        Predicate.isString(failure.message)
            ? failure.message
            : "";

    if (message !== "") return message;

    const tag = tagOf(failure);

    // An error class without a message says its tag; any other value says itself.
    const own =
        failure instanceof Error || tag !== UNTAGGED ? "" : asText(failure);

    if (own !== "" && own !== "{}") return own;

    return tag === UNTAGGED ? "The tool failed and gave no reason." : tag;
};

/** What a tool says of its own failures: whether it only reads, and the tags that changed nothing. */
interface FailureRule {
    readonly tool: string;
    readonly readOnly: boolean;
    readonly changedNothing: ReadonlySet<string>;
}

/**
 * Whether a failure leaves the call's outcome unknown. A write's outcome is never assumed (invariant 5): only
 * the tool's own word, for the tool or for this tag, makes a failure one that changed nothing. A failure without
 * a tag is in no list of tags, so in a tool that is not `readOnly` its outcome is unknown.
 */
const isUnknown = <Failure>(rule: FailureRule, failure: Failure): boolean =>
    (Predicate.hasProperty(failure, "unknownOutcome") &&
        failure.unknownOutcome === true) ||
    !(rule.readOnly || rule.changedNothing.has(tagOf(failure)));

/** What the agent reads after a failure that the tool did not classify: it must not take it for "nothing happened". */
const unknownNote = (tool: string) =>
    ` The outcome of ${tool} is unknown: it may have taken effect. Check its effect before you call it again.`;

/**
 * A failure of the tool as the result of the call, with its tag for the person who reads the Ticket's history.
 * The failure is the copy that crossed out of the plugin's run: reading it runs no code of the plugin.
 */
const failureAnswer = <Failure>(rule: FailureRule, failure: Failure) =>
    Effect.gen(function* () {
        const redact = yield* PluginRedactor;
        const unknown = isUnknown(rule, failure);
        const tag = tagOf(failure);
        const text = failureText(failure);

        yield* Effect.logWarning(
            "a plugin's tool failed with a declared error",
            {
                tool: rule.tool,
                tag: redact(tag),
                error: redact(text),
                outcome: unknown ? "unknown" : "changed nothing",
            }
        );

        const data = { error: { tag } };

        if (!unknown) {
            const failed: PluginToolAnswer = { text, data, isError: true };

            return failed;
        }

        // An error that says itself that the outcome is unknown has the author's words for it.
        const said =
            Predicate.hasProperty(failure, "unknownOutcome") &&
            failure.unknownOutcome === true;

        const answer: PluginToolAnswer = {
            text: said ? text : text + unknownNote(rule.tool),
            data,
            unknownOutcome: true,
        };

        return answer;
    });

/** A tool as the host runs it: the functions with the types the declaration checked. */
interface CheckedDefinition<A> extends Omit<
    ToolDefinition<A, ToolRun, ToolLookup, string, string>,
    "run" | "reconcile"
> {
    readonly run: (args: A) => ToolRun;
    readonly reconcile?: (args: A) => ToolLookup;
}

/**
 * Declare a tool: `haumea.tool({ name, description, parameters, run })`. The arguments are decoded by
 * `parameters` before `run`; what `run` requires is in the type of the answer, and `haumea.plugin` checks it
 * against what the plugin provides. A `run` that returns a plain value or a promise does not compile.
 */
export const declareTool = <
    A,
    Run,
    Looked = never,
    const Tags extends string = never,
    const Name extends string = string,
>(
    definition: ToolDefinition<A, Run, Looked, Tags, Name>
): Declared<A, Run, Looked, Tags, Name> =>
    // SAFETY: `Declared` is the tool for every definition whose functions return the Effects a tool takes and
    // whose tags are the tool's own. For any other one it is a type that no list of tools takes, so the plugin
    // does not compile, and this value is never used. The host checks again what each function answers when it
    // runs (`asked`).
    boundTool(definition as CheckedDefinition<A>) as Declared<
        A,
        Run,
        Looked,
        Tags,
        Name
    >;

/** What the removed second parameter of `run` held, and where it is now. */
const CALL_IS_A_SERVICE =
    "The second parameter `call` is gone: the call is the service ToolCall (`const call = yield* haumea.ToolCall`), the Ticket is CurrentTicket, and the host interrupts the Effect in place of `call.signal`.";

/** The declared tool of a definition. The definition is read one time, here: a later change of it changes nothing. */
const boundTool = <A>(given: CheckedDefinition<A>) => {
    const definition = written(given);
    const { run: runs, reconcile } = definition;

    // The data of the definition is the host's own copy. A Schema stays what it is: its decoding runs confined.
    const parameters = Schema.isSchema(definition.parameters)
        ? definition.parameters
        : plain(definition.parameters);

    const changedNothing = plain(definition.changedNothing);

    return declared(
        "haumea/Tool",
        definition.name,
        (host: PluginHost): AgentTool => {
            const timeoutSeconds = definition.timeoutSeconds ?? 120;

            const rule: FailureRule = {
                tool: definition.name,
                readOnly: definition.readOnly === true,
                changedNothing: new Set(
                    Array.isArray(changedNothing) ? changedNothing : []
                ),
            };

            const attributes = (call: PluginToolCall) => ({
                call: call.id,
                ticket: call.ticket.id,
            });

            /** One run in the plugin's context. With `typedFailure`, its failure is still the tool's own error. */
            const typed = (
                args: A,
                call: PluginToolCall,
                options?: RunOptions
            ) =>
                Effect.flatMap(Clock.currentTimeMillis, (now) =>
                    host.run(
                        `tool.${definition.name}`,
                        attributes(call),
                        callContext(definition.name, timeoutSeconds, call, now),
                        asked(`\`run\` of the tool ${definition.name}`, () =>
                            runs(args)
                        ),
                        options
                    )
                );

            const bound: Draft<BoundTool<A>> = {
                name: definition.name,
                description: definition.description,
                parameters,
                run: (args, call) =>
                    hostWork(
                        typed(args, call).pipe(
                            Effect.tapError((failure) =>
                                Effect.flatMap(PluginRedactor, (redact) =>
                                    Effect.annotateCurrentSpan(
                                        "error.tag",
                                        redact(tagOf(failure))
                                    )
                                )
                            ),
                            Effect.catch((failure) =>
                                failureAnswer(rule, failure)
                            )
                        )
                    ),
            };

            if (definition.readOnly !== undefined)
                bound.readOnly = definition.readOnly;

            if (definition.timeoutSeconds !== undefined)
                bound.timeoutSeconds = definition.timeoutSeconds;

            if (reconcile !== undefined)
                bound.reconcile = (args, call) =>
                    hostWork(
                        Effect.flatMap(Clock.currentTimeMillis, (now) =>
                            host.run(
                                `reconcile.${definition.name}`,
                                attributes(call),
                                callContext(
                                    definition.name,
                                    timeoutSeconds,
                                    call,
                                    now
                                ),
                                asked(
                                    `\`reconcile\` of the tool ${definition.name}`,
                                    () => reconcile(args)
                                )
                            )
                        )
                    );

            /**
             * The decoding of a call's arguments, in the plugin's own fiber: a Schema of a plugin can run the
             * plugin's code, such as a filter or a transformation. The decoded value is the plugin's, for `run`.
             */
            const decoding = <Decoded, E>(
                work: Effect.Effect<Decoded, E>
            ): Effect.Effect<Decoded, E> =>
                host.step(work, { ownAnswer: true });

            const tool = checkedTool(
                bound,
                (runs === undefined
                    ? `the tool ${definition.name} needs the function \`run\`, which returns an Effect`
                    : functionFault(
                          `\`run\` of the tool ${definition.name}`,
                          runs,
                          1,
                          CALL_IS_A_SERVICE
                      )) ??
                    functionFault(
                        `\`reconcile\` of the tool ${definition.name}`,
                        reconcile,
                        1,
                        CALL_IS_A_SERVICE
                    ),
                decoding
            );

            host.tools.set(definition.name, (args, call) =>
                Effect.flatMap(
                    Schema.isSchema(parameters)
                        ? decoding(
                              Effect.orDie(
                                  Schema.decodeUnknownEffect(parameters)(args)
                              )
                          )
                        : // SAFETY: a tool with a plain JSON Schema takes its arguments as the JSON they are.
                          Effect.succeed(args as A),
                    (decoded) =>
                        typed(
                            decoded,
                            {
                                id: call.id,
                                ticket: TEST_TICKET,
                                progress: () => undefined,
                            },
                            { typedFailure: true }
                        )
                )
            );

            return tool;
        }
    );
};
