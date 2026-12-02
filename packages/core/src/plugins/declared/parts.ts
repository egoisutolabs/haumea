// Owns the declaration of the parts that are not tools: `haumea.hooks`, `haumea.command`, `haumea.model` and
// `haumea.source`. Each declaration keeps what its Effects require in its type, and binds to the plugin's host
// when the plugin is made.
import {
    Context,
    Data,
    Duration,
    Effect,
    Option,
    Predicate,
    type Schema,
    Stream,
} from "effect";
import type { ActivityEntry } from "../../admin/activity.ts";
import type { SourceKind } from "../../sources/kind.ts";
import type { PluginCommand } from "../command.ts";
import type {
    Confirmation,
    Denial,
    PluginHooks,
    ToolCallEvent,
    ToolResultEvent,
} from "../hooks.ts";
import type {
    BoundModelRequest,
    CustomModel,
    ModelRequest,
    ModelResponse,
} from "../models.ts";
import { simpleSource } from "../simple-source.ts";
import type {
    PluginMessage,
    PollTurn,
    SendRefusal,
    SimpleSource,
} from "../source/definition.ts";
import type { ReceiveAnswers } from "../source/event.ts";
import type { PluginRequest, Verdict } from "../source/verify.ts";
import { asked, hostWork } from "../work.ts";
import type { Erased } from "./host.ts";
import { declared, type DeclaredPart } from "./made.ts";
import { plain, written } from "./plain.ts";
import { confinedSetup } from "./setup.ts";
import {
    type Fitting,
    functionFault,
    REQUIRED,
    type NeedsOf,
    type ReturnsEffect,
    type SuccessOf,
} from "./returns.ts";
import { CurrentCommand, CurrentTicket, PluginData } from "./services.ts";

/** A bound part while it is built: each function is added only when the author gave it. */
type Draft<T> = { -readonly [K in keyof T]: T[K] };

/** A function of a part that cannot be used as it is written stops the load, with its sentence. */
const refuse = (fault: string | undefined): void => {
    if (fault !== undefined) throw new TypeError(fault);
};

// Hooks.

/** A `toolCall` hook fails with this to stop the call: the agent reads the reason. The same as `{ deny }`. */
export class ToolCallDenied extends Data.TaggedError("ToolCallDenied")<{
    readonly reason: string;
}> {}

/** A `toolCall` hook fails with this to make the call wait for a person. The same as `{ confirm }`. */
export class ConfirmationRequired extends Data.TaggedError(
    "ConfirmationRequired"
)<{
    readonly reason: string;
}> {}

/** Hooks as their author writes them. Any failure but the two refusals above refuses the call: fail closed. */
export interface HooksDefinition<Call, Result, Activity> {
    /** Succeed with nothing to let the call go on, with `{ deny }` or `{ confirm }`, or fail with a refusal. */
    readonly toolCall?: (event: ToolCallEvent) => Call;
    readonly toolResult?: (event: ToolResultEvent) => Result;
    readonly activity?: (entry: ActivityEntry) => Activity;
}

/**
 * Nothing more for a `toolCall` hook that answers one of its three forms. For another answer, a field that cannot
 * be given: the compiler then names the sentence below and what the hook answers. (An Effect of any value passes
 * for an Effect of nothing in TypeScript, so the answer is checked here and not by the type of the hook alone.)
 */
export type RightAnswer<Call> = [Call] extends [
    Effect.Effect<Erased, Erased, Erased>,
]
    ? [SuccessOf<Call>] extends [Denial | Confirmation | void]
        ? unknown
        : {
              readonly "A toolCall hook answers nothing, { deny: text } or { confirm: text }. This one answers": SuccessOf<Call>;
          }
    : ReturnsEffect<
          "toolCall",
          Call,
          Effect.Effect<Denial | Confirmation | void, Erased, Erased>
      >;

type Notice = Effect.Effect<void, Erased, Erased>;

/** Declared hooks. `RCall` is what the two call hooks need; `RActivity` what the activity hook needs. */
export interface DeclaredHooks<out RCall, out RActivity> extends DeclaredPart<
    "haumea/Hooks",
    PluginHooks,
    RCall,
    "hooks"
> {
    readonly activityNeeds?: (_: never) => RActivity;
}

const eventAttributes = (event: ToolCallEvent) => ({
    call: event.call.id,
    ticket: event.ticket.id,
    tool: event.call.tool,
});

/** The hooks as the host runs them: the functions with the types the declaration checked. */
interface CheckedHooks {
    readonly toolCall?: (
        event: ToolCallEvent
    ) => Effect.Effect<Denial | Confirmation | void, Erased, Erased>;
    readonly toolResult?: (event: ToolResultEvent) => Notice;
    readonly activity?: (entry: ActivityEntry) => Notice;
}

/** Declare hooks: `haumea.hooks({ toolCall, toolResult, activity })`. Each one returns an Effect. */
export const declareHooks = <Call = never, Result = never, Activity = never>(
    definition: HooksDefinition<Call, Result, Activity>
): HooksOf<Call, Result, Activity> =>
    // SAFETY: `HooksOf` is the hooks for every definition whose functions return the Effects a hook takes. For
    // any other one it is a type that no plugin takes, and this value is never used.
    hooksOf(definition) as HooksOf<Call, Result, Activity>;

/**
 * What `haumea.hooks` answers: the declared hooks, or the sentence of the first hook that does not return the
 * Effect it must, which the compiler shows where the hooks are put into `hooks`.
 */
export type HooksOf<Call, Result, Activity> = Fitting<
    RightAnswer<Call>,
    Fitting<
        ReturnsEffect<"toolResult", Result, Notice>,
        Fitting<
            ReturnsEffect<"activity", Activity, Notice>,
            DeclaredHooks<NeedsOf<Call> | NeedsOf<Result>, NeedsOf<Activity>>
        >
    >
>;

/** The declared hooks of a definition. */
const hooksOf = <Call, Result, Activity>(
    given: HooksDefinition<Call, Result, Activity>
): DeclaredHooks<Erased, Erased> => {
    // The definition is read one time, here: a later change of it changes nothing.
    const definition = written(given);

    return declared("haumea/Hooks", "hooks", (host): PluginHooks => {
        // SAFETY: `RightAnswer` and `ReturnsEffect` checked the functions where the hooks are declared, and the
        // host checks what each one answers when it runs (`asked`, and `gates.ts` for the value).
        // A field that no hook has stays, so that the check of the parts names it with the hooks that exist.
        const { toolCall, toolResult, activity, ...unknown } =
            definition as CheckedHooks;

        for (const [name, hook] of Object.entries({
            toolCall,
            toolResult,
            activity,
        }))
            refuse(functionFault(`The hook \`${name}\``, hook, 1));

        const hooks: Draft<PluginHooks> = { ...plain(unknown) };

        if (toolCall !== undefined)
            hooks.toolCall = (event) =>
                hostWork(
                    host.run(
                        "hook.toolCall",
                        eventAttributes(event),
                        Context.make(CurrentTicket, event.ticket),
                        // The two refusals become their data in the plugin's own fiber: the host reads the
                        // answer as a copy, and no object of the plugin.
                        asked("The hook `toolCall`", () =>
                            toolCall(event)
                        ).pipe(
                            Effect.catchIf(
                                (failure) => failure instanceof ToolCallDenied,
                                (denied) =>
                                    Effect.succeed<Denial>({
                                        deny: denied.reason,
                                    })
                            ),
                            Effect.catchIf(
                                (failure) =>
                                    failure instanceof ConfirmationRequired,
                                (wanted) =>
                                    Effect.succeed<Confirmation>({
                                        confirm: wanted.reason,
                                    })
                            )
                        )
                    )
                );

        if (toolResult !== undefined)
            hooks.toolResult = (event) =>
                hostWork(
                    host.run(
                        "hook.toolResult",
                        eventAttributes(event),
                        Context.make(CurrentTicket, event.ticket),
                        asked("The hook `toolResult`", () => toolResult(event))
                    )
                );

        if (activity !== undefined)
            hooks.activity = (entry) =>
                hostWork(
                    host.run(
                        "hook.activity",
                        { entry: entry.id },
                        Context.empty(),
                        asked("The hook `activity`", () => activity(entry))
                    )
                );

        return hooks;
    });
};

// Commands.

/** A command as its author writes it. The command line's context is the service `CurrentCommand`. */
export interface CommandDefinition<Run, Name extends string, Lazy> {
    /** The first word after `haumea`. Lower case, digits and `-`. */
    readonly name: Name;
    /** One line for `haumea help`. */
    readonly description: string;
    /**
     * `false` for a command that needs none of the plugin's own services: the plugin's Layer is then not built
     * for it, so `haumea <name>` opens no client. Such a command can require only what haumea gives.
     */
    readonly layer?: Lazy;
    /** Run the command with the words after its name: an Effect. A failure ends the command with code 1. */
    readonly run: (words: ReadonlyArray<string>) => Run;
}

declare const WithoutLayer: unique symbol;

/** A declared command. One declared with `layer: false` is marked: the plugin's Layer gives it nothing. */
export type DeclaredCommand<
    R,
    Name extends string = string,
    Lazy = unknown,
> = DeclaredPart<"haumea/Command", PluginCommand, R, Name> & {
    readonly [WithoutLayer]?: Lazy;
};

/** Declare a command: `haumea.command({ name, description, run })`. */
export const declareCommand = <
    Run,
    const Name extends string = string,
    const Lazy extends boolean = true,
>(
    definition: CommandDefinition<Run, Name, Lazy>
): Fitting<
    ReturnsEffect<"run", Run, Notice>,
    DeclaredCommand<NeedsOf<Run>, Name, Lazy>
> =>
    // SAFETY: the answer is the command for every definition whose `run` returns an Effect. For any other one
    // it is a type that no list of commands takes, and this value is never used.
    commandOf(definition) as Fitting<
        ReturnsEffect<"run", Run, Notice>,
        DeclaredCommand<NeedsOf<Run>, Name, Lazy>
    >;

/** The declared command of a definition. */
const commandOf = <Run, Name extends string, Lazy>(
    given: CommandDefinition<Run, Name, Lazy>
): DeclaredCommand<Erased, Name, Lazy> => {
    // The definition is read one time, here: a later change of it changes nothing.
    const definition = written(given);

    return declared(
        "haumea/Command",
        definition.name,
        (host): PluginCommand => {
            // SAFETY: `ReturnsEffect` checked `run` where the command is declared; `asked` checks its answer.
            const run = definition.run as (
                words: ReadonlyArray<string>
            ) => Notice;

            refuse(
                functionFault(
                    `\`run\` of the command ${definition.name}`,
                    run,
                    1,
                    run === undefined
                        ? REQUIRED
                        : "The second parameter `context` is gone: it is the service CurrentCommand (`const command = yield* haumea.CurrentCommand`), and `command.say(text)` is an Effect."
                )
            );

            // A field that no command has stays, so that the check of the parts names it.
            const { layer: _layer, run: _run, ...data } = definition;

            return {
                ...plain(data),
                run: (words, context) =>
                    hostWork(
                        host.run(
                            `command.${definition.name}`,
                            {},
                            Context.make(CurrentCommand, {
                                words,
                                env: context.env,
                                cwd: context.cwd,
                                config: context.config,
                                secrets: context.secrets,
                                settings: context.settings,
                                // Read at use: the directory is made only for a command that asks for it.
                                get dataDir() {
                                    return context.dataDir;
                                },
                                say: (text) =>
                                    Effect.sync(() => context.say(text)),
                            }),
                            asked(
                                `\`run\` of the command ${definition.name}`,
                                () => run(words)
                            ),
                            { layer: definition.layer !== false }
                        )
                    ),
            };
        }
    );
};

// Custom models.

/** One piece of a streamed answer: more text, and at any point the tool calls and the usage. */
export type ModelChunk = Partial<ModelResponse>;

type Generated =
    | Effect.Effect<ModelResponse, Erased, Erased>
    | Stream.Stream<ModelChunk, Erased, Erased>;

/** A custom model as its author writes it. */
export interface ModelDefinition<Made, Name extends string> {
    readonly name: Name;
    /**
     * Answer one request. An Effect answers the whole response. A Stream answers it in pieces: each `text` is
     * shown at once to a person who watches the Ticket and joined into the answer; the last `toolCalls` and
     * `usage` given stand. The host interrupts the work when it stops waiting: no signal is needed.
     */
    readonly generate: (request: ModelRequest) => Made;
}

/** What a model's `generate` requires: of the Effect, or of the Stream. */
type GenerateNeeds<Made> =
    Made extends Stream.Stream<infer _A, infer _E, infer R> ? R : NeedsOf<Made>;

/** The check of `generate`: an Effect of the response or a Stream of its pieces. */
type ReturnsAnswer<Made> = [Made] extends [Generated]
    ? unknown
    : [Made] extends [
            | Effect.Effect<Erased, Erased, Erased>
            | Stream.Stream<Erased, Erased, Erased>,
        ]
      ? {
            readonly "`generate` returns an Effect or a Stream that does not fit: an Effect succeeds with the response { text, toolCalls, usage }, a Stream gives pieces of it. It returns": Made;
        }
      : ReturnsEffect<"generate", Made, Generated>;

/** A declared model. */
export type DeclaredModel<R, Name extends string = string> = DeclaredPart<
    "haumea/Model",
    CustomModel,
    R,
    Name
>;

/** The whole answer of a stream of pieces. Each text goes to the live preview as it comes. */
const collected = <E, R>(
    pieces: Stream.Stream<ModelChunk, E, R>,
    onText: BoundModelRequest["onText"]
): Effect.Effect<ModelResponse, E, R> =>
    Stream.runFold(
        pieces,
        (): ModelResponse => ({}),
        (whole, piece) => {
            if (piece.text !== undefined && piece.text !== "")
                onText?.(piece.text);

            const joined: ModelResponse = { ...whole, ...piece };

            return piece.text === undefined && whole.text === undefined
                ? joined
                : {
                      ...joined,
                      text: `${whole.text ?? ""}${piece.text ?? ""}`,
                  };
        }
    );

/** Declare a custom model: `haumea.model({ name, generate })`. `generate` returns an Effect or a Stream. */
export const declareModel = <Made, const Name extends string = string>(
    definition: ModelDefinition<Made, Name>
): Fitting<ReturnsAnswer<Made>, DeclaredModel<GenerateNeeds<Made>, Name>> =>
    // SAFETY: the answer is the model for every definition whose `generate` returns an Effect or a Stream. For
    // any other one it is a type that no list of models takes, and this value is never used.
    modelOf(definition) as Fitting<
        ReturnsAnswer<Made>,
        DeclaredModel<GenerateNeeds<Made>, Name>
    >;

/** The declared model of a definition. */
const modelOf = <Made, Name extends string>(
    given: ModelDefinition<Made, Name>
): DeclaredModel<Erased, Name> => {
    // The definition is read one time, here: a later change of it changes nothing.
    const definition = written(given);

    return declared("haumea/Model", definition.name, (host): CustomModel => {
        // SAFETY: `ReturnsAnswer` checked `generate` where the model is declared; its answer is checked below.
        const generate = definition.generate as (
            request: ModelRequest
        ) => Generated;

        const place = `\`generate\` of the model ${definition.name}`;

        refuse(
            functionFault(
                place,
                generate,
                1,
                generate === undefined
                    ? REQUIRED
                    : "It gets the request alone: `request.signal` and `request.onText` are gone. The host interrupts the Effect, and a Stream of pieces takes the place of `onText`."
            )
        );

        const { generate: _generate, ...data } = definition;

        return {
            // A field that no model has stays, so that the check of the parts names it.
            ...plain(data),
            generate: (request) =>
                hostWork(
                    host.run(
                        `model.${definition.name}`,
                        {},
                        Context.empty(),
                        Effect.suspend(() => {
                            // The plugin gets a copy of the request: the history stays the host's own.
                            const made = generate(
                                plain({
                                    system: request.system,
                                    messages: request.messages,
                                    tools: request.tools,
                                })
                            );

                            return Stream.isStream(made)
                                ? collected(made, request.onText)
                                : asked(place, () => made);
                        })
                    )
                ),
        };
    });
};

// Simple Sources.

/** A poll as its author writes it: how often, and one turn. */
export interface PollDefinition<S, Turn> {
    /** The time between two turns, such as `"30 seconds"`. */
    readonly every: Duration.Input;
    /**
     * One turn: read what is new after `cursor`, which is nothing on the first turn, and answer the events with
     * the cursor of the next turn. haumea stores every event first and the cursor after, so a turn that a crash
     * cut runs again: give each event its provider's `id`, and haumea drops the copy.
     */
    readonly run: (cursor: Schema.Json | undefined, settings: S) => Turn;
}

/**
 * A simple Source as its author writes it: the fields of a webhook or a poll, with `verify`, `receive`, `send`
 * and `poll.run` as Effects. `secret` and `binds` only pick a value out of what they get: they return it.
 */
export interface SourceDefinition<
    S,
    Checked,
    Received,
    Sent,
    Turn,
    Kind extends string,
> extends Omit<
    SimpleSource<S>,
    "kind" | "verify" | "receive" | "send" | "poll"
> {
    readonly kind: Kind;
    /** The provider's own authentication: succeed with `true`, or with `false` or a short reason to refuse. */
    readonly verify?: (request: PluginRequest, settings: S) => Checked;
    /** Translate a request into what haumea does with it: an event, another answer, a list, or nothing. */
    readonly receive?: (
        body: Schema.Json | undefined,
        settings: S,
        request: PluginRequest
    ) => Received;
    /** Send a message. A failure is tried again later, unless it succeeds with `{ retry: false, reason }`. */
    readonly send?: (message: PluginMessage, settings: S) => Sent;
    /** Ask the provider for what is new at an interval, for a provider that has no webhook. */
    readonly poll?: PollDefinition<S, Turn>;
}

type Checks = Effect.Effect<Verdict, Erased, Erased>;

type Receives = Effect.Effect<ReceiveAnswers, Erased, Erased>;

type Sends = Effect.Effect<void | SendRefusal, Erased, Erased>;

type Polls = Effect.Effect<PollTurn, Erased, Erased>;

/**
 * The fields of `haumea.source` with each function at its widest type: for a helper of a test or of a plugin that
 * puts a definition together from parts.
 */
export type SourceFields<S> = SourceDefinition<
    S,
    Checks,
    Receives,
    Sends,
    Polls,
    string
>;

/** A declared Source kind of the simple form. */
export type DeclaredSource<R, Kind extends string = string> = DeclaredPart<
    "haumea/Source",
    SourceKind,
    R,
    Kind
>;

/**
 * What `haumea.source` answers: the declared kind, or the sentence of the first function that does not return
 * the Effect it must, which the compiler shows where the kind is used.
 */
export type SourceOf<
    Checked,
    Received,
    Sent,
    Turn,
    Kind extends string,
> = Fitting<
    ReturnsEffect<"verify", Checked, Checks>,
    Fitting<
        ReturnsEffect<"receive", Received, Receives>,
        Fitting<
            ReturnsEffect<"send", Sent, Sends>,
            Fitting<
                ReturnsEffect<"poll.run", Turn, Polls>,
                DeclaredSource<
                    | NeedsOf<Checked>
                    | NeedsOf<Received>
                    | NeedsOf<Sent>
                    | NeedsOf<Turn>,
                    Kind
                >
            >
        >
    >
>;

/** The functions of a Source as the host runs them: with the types the declaration checked. */
interface CheckedSource<S> {
    readonly verify?: (request: PluginRequest, settings: S) => Checks;
    readonly receive?: (
        body: Schema.Json | undefined,
        settings: S,
        request: PluginRequest
    ) => Receives;
    readonly send?: (message: PluginMessage, settings: S) => Sends;
    readonly poll?: PollDefinition<S, Polls>;
}

/** The store of the cursors of a plugin's polls: one key for each instance. */
const CURSORS = "poll-cursors";

/**
 * Declare a Source kind in the simple form: `haumea.source({ kind, description, settings, verify, receive, send })`
 * for a webhook, with `poll` for a provider that must be asked. A socket needs the full contract, `defineSource`.
 */
export const declareSource = <
    S,
    Checked = never,
    Received = never,
    Sent = never,
    Turn = never,
    const Kind extends string = string,
>(
    definition: SourceDefinition<S, Checked, Received, Sent, Turn, Kind>
): SourceOf<Checked, Received, Sent, Turn, Kind> =>
    // SAFETY: `SourceOf` is the kind for every definition whose functions return the Effects a Source takes. For
    // any other one it is a type that no plugin takes, and this value is never used. `asked` checks again what
    // each function answers when it runs.
    sourceOf(definition) as SourceOf<Checked, Received, Sent, Turn, Kind>;

/** The declared kind of a definition. */
const sourceOf = <S, Checked, Received, Sent, Turn, Kind extends string>(
    given: SourceDefinition<S, Checked, Received, Sent, Turn, Kind>
): DeclaredSource<Erased, Kind> => {
    // The definition is read one time, here: a later change of it changes nothing.
    const definition = written(given);

    return declared("haumea/Source", definition.kind, (host): SourceKind => {
        const {
            verify: _verify,
            receive: _receive,
            send: _send,
            poll: _poll,
            settings,
            setup,
            secret,
            binds,
            ...data
        } = definition;

        // SAFETY: `ReturnsEffect` checked each function where the Source is declared; `asked` checks its answer.
        const { verify, receive, send, poll } = definition as CheckedSource<S>;

        const place = (name: string) =>
            `\`${name}\` of the Source kind ${definition.kind}`;

        const part = (name: string) => `source.${definition.kind}.${name}`;

        refuse(functionFault(place("verify"), verify, 2));
        refuse(functionFault(place("receive"), receive, 3));
        refuse(functionFault(place("send"), send, 2));
        refuse(functionFault(place("poll.run"), poll?.run, 2));

        // The data of the definition is the host's own copy; the Schema of the settings stays what it is, and
        // the three plain functions run in a fiber that holds nothing (`host.sync`).
        const bound: Draft<SimpleSource<S>> = { ...plain(data), settings };

        if (setup !== undefined)
            bound.setup = Predicate.isFunction(setup)
                ? confinedSetup(host, setup)
                : setup;

        if (secret !== undefined)
            bound.secret = Predicate.isFunction(secret)
                ? (given) => host.sync(() => secret(given))
                : secret;

        if (binds !== undefined)
            bound.binds = Predicate.isFunction(binds)
                ? (event) => host.sync(() => binds(plain(event)))
                : binds;

        /** Keep the cursor of a turn whose events are all stored. A turn without a cursor keeps the old one. */
        const kept = (instance: string, cursor: Schema.Json | undefined) =>
            cursor === undefined
                ? Effect.void
                : hostWork(
                      host.run(
                          part("poll.cursor"),
                          { instance },
                          Context.empty(),
                          Effect.flatMap(PluginData, (data) =>
                              data.store(CURSORS).set(instance, cursor)
                          )
                      )
                  );

        if (verify !== undefined)
            bound.verify = (request, settings) =>
                hostWork(
                    host.run(
                        part("verify"),
                        {},
                        Context.empty(),
                        asked(place("verify"), () => verify(request, settings))
                    )
                );

        if (receive !== undefined)
            bound.receive = (body, settings, request) =>
                hostWork(
                    host.run(
                        part("receive"),
                        {},
                        Context.empty(),
                        asked(place("receive"), () =>
                            receive(body, settings, request)
                        )
                    )
                );

        if (send !== undefined)
            bound.send = (message, settings) =>
                hostWork(
                    host.run(
                        part("send"),
                        { message: message.id },
                        Context.empty(),
                        asked(place("send"), () => send(message, settings))
                    )
                );

        if (poll !== undefined)
            bound.poll = {
                // A duration is read into the host's own value: the loop sleeps on it at each turn.
                every: Option.getOrElse(
                    Duration.fromInput(poll.every),
                    () => poll.every
                ),
                turn: (instance, settings) =>
                    hostWork(
                        host.run(
                            part("poll"),
                            { instance },
                            Context.empty(),
                            Effect.gen(function* () {
                                const data = yield* PluginData;

                                // The cursor is read at each turn: the store's file is its one record.
                                const cursor = yield* data
                                    .store(CURSORS)
                                    .get(instance);

                                const made = yield* asked(
                                    place("poll.run"),
                                    () => poll.run(cursor, settings)
                                );

                                // A plugin is often JavaScript: a turn may answer what no type allows.
                                const turn: PollTurn =
                                    yield* Predicate.isObject(made)
                                        ? Effect.succeed(made)
                                        : Effect.die(
                                              new TypeError(
                                                  `${place("poll.run")} must succeed with { events, cursor }. Leave \`events\` out for a turn that found nothing.`
                                              )
                                          );

                                // The events and the cursor are the host's own copies; the commit is the
                                // host's own Effect.
                                const next = plain(turn.cursor);

                                return {
                                    events: plain(turn.events),
                                    commit: kept(instance, next),
                                };
                            }),
                            { ownAnswer: true }
                        )
                    ),
            };

        return simpleSource<S>(bound, host);
    });
};
