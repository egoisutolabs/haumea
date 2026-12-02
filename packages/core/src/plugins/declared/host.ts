// Owns the place where a plugin's Effect runs. The host runs it in its own fiber, so a deadline and a stop are
// interruptions, and it runs it with a context that holds only what a plugin may have: the observability of the
// host (log, tracer, clock), an HTTP client, the plugin's own data and settings, and the services of the
// plugin's own Layer. The Engine, the state and the Policy are not in that context, whoever asks for them.
import {
    Cause,
    Clock,
    Console,
    Context,
    Deferred,
    Duration,
    Effect,
    Exit,
    Fiber,
    Layer,
    Logger,
    Predicate,
    Random,
    References,
    Scheduler,
    Scope,
    Tracer,
} from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import {
    type PluginData as DataDirectory,
    pluginData,
    temporaryDataRoot,
} from "../data.ts";
import type { ToolArgs } from "../../agent/tool.ts";
import type { Redactor } from "../redact.ts";
import type { PluginToolAnswer } from "../tool.ts";
import { PluginFailure } from "../work.ts";
import type { ToolFailure } from "./tool.ts";
import { PluginData, PluginDataError, type PluginStore } from "./services.ts";

/** Services whose requirements were checked when the part was declared. The host holds them without their type. */
// oxlint-disable-next-line typescript/no-explicit-any -- the requirement of a declared part is checked at its declaration; a list of parts has no one type for them
export type Erased = any;

/** What the loader tells a host about its plugin: the name in logs and spans, the redactor, and the data. */
export interface HostBinding {
    readonly name: string;
    readonly redact: Redactor;
    readonly data: DataDirectory;
}

/** The typed run of one tool, before its failures become a result: a test reads the tag of its error there. */
export type TypedToolRun = (
    args: ToolArgs,
    call: { readonly id: string }
) => Effect.Effect<PluginToolAnswer, ToolFailure>;

/** The place one plugin's Effect parts run in. */
export interface PluginHost {
    /** Whether the plugin gave a Layer or a scoped start: it then has something to open when serving starts. */
    readonly opens: boolean;
    /** Whether the plugin gave a Layer. */
    readonly layered: boolean;
    readonly bind: (binding: Partial<HostBinding>) => void;
    /**
     * Build the plugin's Layer, or `replacement` in its place, and run its scoped start, in the scope of the
     * caller. The services stay for every part until that scope closes; the finalizers run then, last one first.
     * Every way the Layer or the start ends badly (a failure, a defect, an interruption of its own) is one
     * failure whose text names the plugin and the part, with the plugin's secrets replaced.
     */
    readonly open: (
        replacement?: Layer.Layer<never, Erased, Erased>,
        /** `"layer"` builds the Layer and does not run the start: what `haumea plugin check` does. */
        only?: "layer"
    ) => Effect.Effect<void, PluginFailure, Scope.Scope>;
    /**
     * Run the work of one part, confined, in a scope of its own that closes when the work ends, in a span named
     * for the plugin and the part. Without an opened Layer, the Layer is built for this one run, unless the part
     * said that it needs none (`layer: false`).
     */
    readonly run: <A, E>(
        part: string,
        attributes: Readonly<Record<string, string>>,
        own: Context.Context<never>,
        work: Effect.Effect<A, E, Erased>,
        options?: { readonly layer: boolean }
    ) => Effect.Effect<A, E>;
    /** The typed runs of the plugin's Effect tools, by name. */
    readonly tools: Map<string, TypedToolRun>;
}

/** What a host is made from: the plugin's Layer, its decoded settings as a service, and its scoped start. */
export interface HostOptions {
    readonly layer?: Layer.Layer<never, Erased, Erased> | undefined;
    readonly settings?: Context.Context<never> | undefined;
    readonly start?: Effect.Effect<unknown, unknown, Erased> | undefined;
}

// The context of a plugin's Effect.

/**
 * The host's own services that a plugin's Effect keeps: time, log settings, the tracer and its current span, and
 * the HTTP client. Each is read-only observability or a default of Effect itself. Nothing else passes.
 */
const KEPT: ReadonlyArray<string> = [
    Clock.Clock.key,
    Scheduler.Scheduler.key,
    Console.Console.key,
    Random.Random.key,
    References.MinimumLogLevel.key,
    References.CurrentLogLevel.key,
    References.CurrentLogAnnotations.key,
    References.CurrentLogSpans.key,
    References.LogToStderr.key,
    References.UnhandledLogLevel.key,
    References.TracerEnabled.key,
    References.TracerSpanAnnotations.key,
    References.TracerSpanLinks.key,
    References.TracerTimingEnabled.key,
    Tracer.Tracer.key,
    Tracer.ParentSpanKey,
    Tracer.MinimumTraceLevel.key,
    Tracer.CurrentTraceLevel.key,
    Tracer.DisablePropagation.key,
    HttpClient.HttpClient.key,
    FetchHttpClient.Fetch.key,
];

/**
 * How long the finalizers of one run may take after the run ended: the same as the close of a plugin's Layer at
 * shutdown (`lifecycle.ts`).
 */
export const FINALIZER_DEADLINE = Duration.seconds(5);

/** The client of a host that has none to give: `fetch`, as Effect's platform wraps it. */
let fetchClient: Context.Context<HttpClient.HttpClient> | undefined;

const defaultClient = (): Context.Context<HttpClient.HttpClient> =>
    (fetchClient ??= Effect.runSync(
        Effect.scoped(Layer.build(FetchHttpClient.layer))
    ));

/** The plugin's data as a service: each method of a store file as an Effect with a typed failure. */
const dataService = (data: DataDirectory): PluginData["Service"] => {
    const attempt = <A>(read: () => A) =>
        Effect.try({
            try: read,
            catch: (error) =>
                new PluginDataError({
                    message:
                        error instanceof Error ? error.message : String(error),
                }),
        });

    return {
        dir: attempt(data.dir),
        store: (name): PluginStore => ({
            get: (key) => attempt(() => data.store(name).get(key)),
            set: (key, value) =>
                attempt(() => data.store(name).set(key, value)),
            delete: (key) => attempt(() => data.store(name).delete(key)),
            entries: attempt(() => data.store(name).entries()),
        }),
    };
};

// The log of a plugin's Effect.

/** A logged value after redaction: the value as it was, a text in its place, or a copy with redacted texts. */
type Logged<Value> = Value | string | object;

/** Every text of a logged value with the plugin's secrets replaced. An error and a cause become their text. */
const redactLogged = <Value>(
    value: Value,
    redact: Redactor,
    depth = 0
): Logged<Value> => {
    if (Predicate.isString(value)) return redact(value);

    if (Cause.isCause(value)) return redact(Cause.pretty(value));

    if (value instanceof Error) return redact(String(value));

    if (depth > 8 || !Predicate.isObject(value)) return value;

    if (Array.isArray(value))
        return value.map(<Item>(item: Item) =>
            redactLogged(item, redact, depth + 1)
        );

    return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [
            redact(key),
            redactLogged(inner, redact, depth + 1),
        ])
    );
};

/**
 * A host logger as a plugin's Effect gets it: the same logger, after the plugin's secrets left the message, the
 * cause and the annotations. `Effect.log*` of a plugin so lands in haumea's log as every other text of it does.
 */
const redactingLogger = (
    logger: Logger.Logger<unknown, unknown>,
    redact: Redactor
): Logger.Logger<unknown, unknown> =>
    Logger.make((options) => {
        const annotations = redactLogged(
            options.fiber.getRef(References.CurrentLogAnnotations),
            redact
        );

        // The logger reads the annotations from the fiber: it gets a view of the fiber with redacted ones.
        const fiber: typeof options.fiber = Object.create(options.fiber, {
            getRef: {
                value: <A>(reference: Context.Reference<A>) =>
                    reference.key === References.CurrentLogAnnotations.key
                        ? annotations
                        : options.fiber.getRef(reference),
            },
        });

        const cause =
            Cause.hasFails(options.cause) || Cause.hasDies(options.cause)
                ? [redact(Cause.pretty(options.cause))]
                : [];

        const message = [options.message].flat();

        return logger.log({
            ...options,
            fiber,
            cause: Cause.empty,
            message: [
                ...message.map(<Part>(part: Part) =>
                    redactLogged(part, redact)
                ),
                ...cause,
            ],
        });
    });

// The host of one plugin.

/** The host of a plugin's parts. `haumea.plugin` makes one for each plugin. */
export const pluginHost = (options: HostOptions = {}): PluginHost => {
    let name = "plugin";
    let redact: Redactor = (text) => text;
    let data: DataDirectory = pluginData(temporaryDataRoot(), "plugin");
    let opened: Context.Context<never> | undefined;

    const loggers = new WeakMap<
        Logger.Logger<unknown, unknown>,
        Logger.Logger<unknown, unknown>
    >();

    const logger = (given: Logger.Logger<unknown, unknown>) => {
        const made =
            loggers.get(given) ??
            // The redactor is read at each line: the loader binds it after the host was made.
            redactingLogger(given, (text) => redact(text));

        loggers.set(given, made);

        return made;
    };

    /** The whole context of this plugin's Effect: what is kept of the host's, then the plugin's own. */
    const confinedContext = (
        host: Context.Context<never>
    ): Context.Context<Erased> => {
        const kept = new Map<string, unknown>();

        for (const key of KEPT)
            if (host.mapUnsafe.has(key)) kept.set(key, host.mapUnsafe.get(key));

        if (!kept.has(HttpClient.HttpClient.key))
            for (const [key, client] of defaultClient().mapUnsafe)
                kept.set(key, client);

        const context = Context.makeUnsafe<Erased>(kept);

        return context.pipe(
            Context.add(
                Logger.CurrentLoggers,
                new Set(
                    [...Context.get(host, Logger.CurrentLoggers)].map(logger)
                )
            ),
            Context.add(PluginData, dataService(data)),
            Context.merge(options.settings ?? Context.empty())
        );
    };

    const confined = <A, E>(
        work: Effect.Effect<A, E, Erased>
    ): Effect.Effect<A, E> => Effect.updateContext(work, confinedContext);

    /**
     * The one failure of a Layer or a start that ended badly. A defect and a failure read the same to the person
     * who starts haumea: the text names the plugin and the part, and holds none of the plugin's secrets.
     */
    const opening = <A, E>(
        what: "Layer" | "start",
        work: Effect.Effect<A, E>
    ): Effect.Effect<A, PluginFailure> =>
        Effect.gen(function* () {
            // A fiber of its own: a stop of the host interrupts this wait, so an exit that holds only an
            // interruption is the plugin's own, and no stop.
            const exit = yield* Fiber.await(yield* Effect.forkChild(work));

            if (Exit.isSuccess(exit)) return exit.value;

            const found = Cause.squash(exit.cause);

            const text = Cause.hasInterruptsOnly(exit.cause)
                ? "it interrupted itself"
                : found instanceof Error
                  ? String(found)
                  : `it failed with ${JSON.stringify(found)}`;

            return yield* Effect.fail(
                new PluginFailure(
                    new Error(
                        `The plugin ${name} did not start: its ${what} failed: ${redact(text)}`
                    )
                )
            );
        });

    const open: PluginHost["open"] = (replacement, only) =>
        Effect.gen(function* () {
            const scope = yield* Scope.Scope;
            const layer = replacement ?? options.layer;

            // Added first, so it runs last: the parts lose the services only after every finalizer ran.
            yield* Scope.addFinalizer(
                scope,
                Effect.sync(() => {
                    opened = undefined;
                })
            );

            const services: Context.Context<never> =
                layer === undefined
                    ? Context.empty()
                    : yield* opening(
                          "Layer",
                          confined(Layer.buildWithScope(layer, scope))
                      );

            opened = services;

            if (options.start !== undefined && only !== "layer")
                yield* opening(
                    "start",
                    confined(
                        options.start.pipe(
                            Effect.provideContext(
                                Context.add(services, Scope.Scope, scope)
                            )
                        )
                    )
                );
        }).pipe(Effect.annotateLogs({ plugin: name }));

    /**
     * Close the scope of one run, and wait for its finalizers no longer than `FINALIZER_DEADLINE`. Answers whether
     * they were late. A finalizer cannot be interrupted, so a late one is left to end by itself: the run does
     * not wait for it, and the log names the plugin.
     */
    const closed = (
        scope: Scope.Closeable,
        exit: Exit.Exit<unknown, unknown>,
        part: string
    ) =>
        Effect.gen(function* () {
            const late = yield* Deferred.make<boolean>();

            yield* Effect.forkDetach(
                Scope.close(scope, exit).pipe(
                    // A finalizer that failed or died is the plugin's fault and no fault of the run: it is told.
                    Effect.catchCause((cause) =>
                        Effect.logWarning("a plugin's finalizer failed", {
                            plugin: name,
                            part,
                            error: redact(String(Cause.squash(cause))),
                        })
                    ),
                    Effect.andThen(Deferred.succeed(late, false))
                )
            );

            const timer = yield* Effect.forkDetach(
                Effect.interruptible(Effect.sleep(FINALIZER_DEADLINE)).pipe(
                    Effect.andThen(Deferred.succeed(late, true))
                )
            );

            const hung = yield* Deferred.await(late);

            // The timer is told to stop and is not waited for: this code cannot be interrupted, and so may be
            // the fibers it forks.
            timer.interruptUnsafe();

            if (hung)
                yield* Effect.logError(
                    "a plugin's finalizer did not end in time; the run goes on without it",
                    {
                        plugin: name,
                        part,
                        seconds: Duration.toSeconds(FINALIZER_DEADLINE),
                    }
                );

            return hung;
        });

    /**
     * The services of one run that has no opened Layer: the Layer built for this run, in the run's scope. A Layer
     * that cannot build is a defect of the part, with a text that names the plugin and holds no secret.
     */
    const builtFor = (scope: Scope.Scope, layer: boolean) =>
        options.layer === undefined || !layer
            ? Effect.succeed(Context.empty())
            : Layer.buildWithScope(options.layer, scope).pipe(
                  Effect.catchCause((cause) =>
                      Cause.hasInterruptsOnly(cause)
                          ? Effect.interrupt
                          : Effect.die(
                                new Error(
                                    `The Layer of the plugin ${name} failed: ${redact(String(Cause.squash(cause)))}`
                                )
                            )
                  )
              );

    const run: PluginHost["run"] = (part, attributes, own, work, needs) =>
        Effect.suspend(() =>
            confined(
                Effect.uninterruptibleMask((restore) =>
                    Effect.gen(function* () {
                        // The scope of this one run: what the work acquires, and the fibers it forks into it.
                        const scope = yield* Scope.make();

                        const body = Effect.gen(function* () {
                            const services: Context.Context<never> =
                                opened ??
                                (yield* builtFor(scope, needs?.layer ?? true));

                            // A fiber of its own in the call's scope: what the work forks ends with it.
                            const fiber = yield* Effect.forkIn(
                                work.pipe(
                                    Effect.provideContext(
                                        Context.merge(services, own)
                                    )
                                ),
                                scope
                            );

                            const exit = yield* Fiber.await(fiber);

                            // This wait was not interrupted, so an interruption here is the plugin's own: it
                            // must not pass for a stop of the host. It is a failure of the part.
                            return yield* Exit.isFailure(exit) &&
                            Cause.hasInterruptsOnly(exit.cause)
                                ? Effect.die(
                                      new Error(
                                          "The plugin's Effect interrupted itself."
                                      )
                                  )
                                : exit;
                        }).pipe(Scope.provide(scope));

                        const exit = yield* Effect.exit(restore(body));

                        // The finalizers have a deadline of their own: one that hangs does not hold the call
                        // past it. What the run answered is then not to be trusted: a release that did not
                        // end may have left its work half done, so the part fails, and a tool's outcome is
                        // unknown.
                        if (yield* closed(scope, exit, part))
                            return yield* Effect.die(
                                new Error(
                                    `A finalizer of the plugin ${name} did not end in ${Duration.toSeconds(FINALIZER_DEADLINE)} seconds.`
                                )
                            );

                        return yield* exit;
                    })
                )
            ).pipe(
                Effect.withSpan(`plugin.${name}.${part}`, {
                    attributes: { plugin: name, ...attributes },
                }),
                Effect.annotateLogs({ plugin: name })
            )
        );

    const host: PluginHost = {
        opens: options.layer !== undefined || options.start !== undefined,
        layered: options.layer !== undefined,
        bind: (binding) => {
            name = binding.name ?? name;
            redact = binding.redact ?? redact;
            data = binding.data ?? data;
        },
        open,
        run,
        tools: new Map(),
    };

    hosts.add(host);

    return host;
};

const hosts = new WeakSet<object>();

/** Whether a value is a host that `pluginHost` made, and not what a plugin's own code put in its place. */
export const isPluginHost = <Value>(
    value: Value
): value is Value & PluginHost => Predicate.isObject(value) && hosts.has(value);
