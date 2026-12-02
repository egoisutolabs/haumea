// Owns the place where a plugin's code runs. Every function that a plugin gives to haumea runs through one host:
// an Effect on a fiber of the plugin's own (`apart.ts`) that is made with the confined context (`context.ts`), a
// plain function inside a fiber that holds nothing. The host waits in its own fiber, so a deadline and a stop are
// interruptions. What comes back is copied into values the host owns before the host reads it (`plain.ts`). The
// Engine, the state and the Policy are in no context a plugin's code can read, however the code got to run.
import {
    Cause,
    Context,
    Deferred,
    Duration,
    Effect,
    Exit,
    Fiber,
    Layer,
    Predicate,
    Scope,
} from "effect";
import {
    type PluginData as DataDirectory,
    pluginData,
    temporaryDataRoot,
} from "../data.ts";
import type { ToolArgs } from "../../agent/tool.ts";
import type { Redactor } from "../redact.ts";
import type { PluginToolAnswer } from "../tool.ts";
import { PluginFailure } from "../work.ts";
import { apart, apartSync, type Erased } from "./apart.ts";
import { confinedContext, wrappers } from "./context.ts";
import { hostError, owned, plain } from "./plain.ts";
import type { ToolFailure } from "./tool.ts";

export type { Erased } from "./apart.ts";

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

/** How one run differs from the rule. */
export interface RunOptions {
    /** `false` for a part that needs none of the plugin's own services: the Layer is not built for its run. */
    readonly layer?: boolean;
    /**
     * `true` when the work itself answers a value that the host's own code made, such as a record of Effects:
     * the answer then crosses as it is. By the rule the answer is copied into plain values (`plain.ts`).
     */
    readonly ownAnswer?: boolean;
    /**
     * `true` for the typed run of a test: the failure crosses as the plugin made it, so the test reads its
     * class and its fields. By the rule a failure and a defect cross as copies that the host owns.
     */
    readonly typedFailure?: boolean;
}

/** The place one plugin's code runs in. No plugin holds it: `haumea.plugin` keeps it for the loader. */
export interface PluginHost {
    /** Whether the plugin gave a Layer or a scoped start: it then has something to open when serving starts. */
    readonly opens: boolean;
    /** Whether the plugin gave a Layer. */
    readonly layered: boolean;
    readonly bind: (binding: Partial<HostBinding>) => void;
    /**
     * Build the plugin's Layer, or `replacement` in its place, and run its scoped start. The services stay for
     * every part until the scope of the caller closes; the plugin's finalizers run then, last one first, in the
     * plugin's own fiber. Every way the Layer or the start ends badly (a failure, a defect, an interruption of
     * its own) is one failure whose text names the plugin and the part, with the plugin's secrets replaced.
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
        options?: RunOptions
    ) => Effect.Effect<A, E>;
    /**
     * Run work that holds what it acquires until the scope of the caller closes, such as the build of a Source's
     * routes or its sender: confined as `run`, with a scope of the plugin's own that is closed in the plugin's
     * own fiber, within `STOP_DEADLINE`, when the caller's scope closes.
     */
    readonly held: <A, E>(
        part: string,
        attributes: Readonly<Record<string, string>>,
        own: Context.Context<never>,
        work: Effect.Effect<A, E, Erased>,
        options?: RunOptions
    ) => Effect.Effect<A, E, Scope.Scope>;
    /**
     * Run one step of a part that acquires nothing, such as the decoding of a call's arguments by the plugin's
     * Schema: confined as `run`, without a scope, a Layer or a span of its own.
     */
    readonly step: <A, E>(
        work: Effect.Effect<A, E, Erased>,
        options?: RunOptions
    ) => Effect.Effect<A, E>;
    /** Call a plain function of the plugin, in a fiber that holds nothing, and answer a copy the host owns. */
    readonly sync: <A>(call: () => A) => A;
    /** The typed runs of the plugin's Effect tools, by name. */
    readonly tools: Map<string, TypedToolRun>;
}

/** What a host is made from: the plugin's Layer, its decoded settings as a service, and its scoped start. */
export interface HostOptions {
    readonly layer?: Layer.Layer<never, Erased, Erased> | undefined;
    readonly settings?: Context.Context<never> | undefined;
    readonly start?: Effect.Effect<unknown, unknown, Erased> | undefined;
}

/**
 * How long the finalizers of one run may take after the run ended: the same as the close of a plugin's Layer at
 * shutdown.
 */
export const FINALIZER_DEADLINE = Duration.seconds(5);

/** How long the finalizers of a plugin's held scope may take when the scope of the caller closes. */
export const STOP_DEADLINE = Duration.seconds(5);

/** A cause with every failure and defect of a plugin as a copy that the host owns. Interruptions stay. */
const ownedCause = <E>(cause: Cause.Cause<E>): Cause.Cause<E> =>
    Cause.fromReasons(
        cause.reasons.map((reason) => {
            if (Cause.isFailReason(reason))
                // SAFETY: the copy has the tag and the message of the failure; the host reads no more of it.
                return Cause.makeFailReason(owned(reason.error) as E);

            return Cause.isDieReason(reason)
                ? Cause.makeDieReason(owned(reason.defect))
                : reason;
        })
    );

/** How a run ended, as the host may read it: the answer and the failure as copies that the host owns. */
const settled = <A, E>(
    exit: Exit.Exit<A, E>,
    options: RunOptions | undefined
): Exit.Exit<A, E> => {
    if (Exit.isSuccess(exit))
        return options?.ownAnswer === true
            ? exit
            : Exit.succeed(plain(exit.value));

    return options?.typedFailure === true
        ? exit
        : Exit.failCause(ownedCause(exit.cause));
};

// The host of one plugin.

/** The host of a plugin's parts. `haumea.plugin` makes one for each plugin. */
export const pluginHost = (options: HostOptions = {}): PluginHost => {
    let name = "plugin";
    let redact: Redactor = (text) => text;
    let data: DataDirectory = pluginData(temporaryDataRoot(), "plugin");
    let opened: Context.Context<never> | undefined;

    // The redactor is read at each text: the loader binds it after the host was made.
    const current: Redactor = (text) => redact(text);
    const wrap = wrappers(current);

    /**
     * The work on a fiber of the plugin's own, made with the confined context of the caller's fiber. No code of a
     * plugin runs on the caller's fiber.
     */
    const confined = <A, E>(
        work: Effect.Effect<A, E, Erased>
    ): Effect.Effect<A, E> =>
        Effect.contextWith((host: Context.Context<never>) =>
            apart(
                confinedContext(
                    host,
                    {
                        redact: current,
                        data: () => data,
                        settings: options.settings,
                    },
                    wrap
                ),
                work
            )
        );

    /**
     * The one failure of a Layer or a start that ended badly. A defect and a failure read the same to the person
     * who starts haumea: the text names the plugin and the part, and holds none of the plugin's secrets.
     */
    const opening = <A, E>(
        what: "Layer" | "start",
        work: Effect.Effect<A, E, Erased>
    ): Effect.Effect<A, PluginFailure> =>
        Effect.gen(function* () {
            // A fiber of its own: a stop of the host interrupts this wait, so an exit that holds only an
            // interruption is the plugin's own, and no stop.
            // SAFETY: what the work requires is in the confined context of this fiber, or is a defect of the work.
            const exit = yield* Fiber.await(
                yield* Effect.forkChild(work as Effect.Effect<A, E>)
            );

            if (Exit.isSuccess(exit)) return exit.value;

            const found = owned(Cause.squash(exit.cause));

            const text = Cause.hasInterruptsOnly(exit.cause)
                ? "it interrupted itself"
                : found instanceof Error
                  ? String(found)
                  : `it failed with ${JSON.stringify(found)}`;

            return yield* Effect.fail(
                hostError(
                    new PluginFailure(
                        hostError(
                            new Error(
                                `The plugin ${name} did not start: its ${what} failed: ${redact(text)}`
                            )
                        )
                    )
                )
            );
        });

    /**
     * Close a scope of the plugin and wait for its finalizers no longer than `deadline`. Answers whether they
     * were late. A finalizer cannot be interrupted, so a late one is left to end by itself: the caller does not
     * wait for it, and the log names the plugin. It runs in the plugin's own fiber, as the finalizers do.
     */
    const closed = (
        scope: Scope.Closeable,
        exit: Exit.Exit<unknown, unknown>,
        part: string,
        deadline: Duration.Duration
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
                            error: redact(String(owned(Cause.squash(cause)))),
                        })
                    ),
                    Effect.andThen(Deferred.succeed(late, false))
                )
            );

            const timer = yield* Effect.forkDetach(
                Effect.interruptible(Effect.sleep(deadline)).pipe(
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
                        seconds: Duration.toSeconds(deadline),
                    }
                );

            return hung;
        });

    /**
     * A scope of the plugin's own that lives until the scope of the caller closes. The caller's scope gets one
     * finalizer of the host, which closes the plugin's scope in the plugin's own fiber: a finalizer of a plugin
     * never runs on the fiber that closes the host's scope.
     */
    const heldScope = (part: string) =>
        Effect.gen(function* () {
            const scope = Scope.makeUnsafe();

            yield* Effect.addFinalizer((exit) =>
                confined(closed(scope, exit, part, STOP_DEADLINE)).pipe(
                    Effect.annotateLogs({ plugin: name })
                )
            );

            return scope;
        });

    const open: PluginHost["open"] = (replacement, only) =>
        Effect.gen(function* () {
            const outer = yield* Scope.Scope;
            const layer = replacement ?? options.layer;

            // Added first, so it runs last: the parts lose the services only after every finalizer ran.
            yield* Scope.addFinalizer(
                outer,
                Effect.sync(() => {
                    opened = undefined;
                })
            );

            const scope = yield* heldScope("start");

            const services: Context.Context<never> =
                layer === undefined
                    ? Context.empty()
                    : yield* confined(
                          opening("Layer", Layer.buildWithScope(layer, scope))
                      );

            opened = services;

            if (options.start !== undefined && only !== "layer")
                yield* confined(
                    opening(
                        "start",
                        options.start.pipe(
                            Effect.provideContext(
                                Context.add(services, Scope.Scope, scope)
                            )
                        )
                    )
                );
        }).pipe(Effect.annotateLogs({ plugin: name }));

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
                                hostError(
                                    new Error(
                                        `The Layer of the plugin ${name} failed: ${redact(String(owned(Cause.squash(cause))))}`
                                    )
                                )
                            )
                  )
              );

    /** The work of one part in a given scope of the plugin, in a fiber of its own under the confined fiber. */
    const worked = <A, E>(
        scope: Scope.Scope,
        own: Context.Context<never>,
        work: Effect.Effect<A, E, Erased>,
        needs: RunOptions | undefined
    ) =>
        Effect.gen(function* () {
            const services: Context.Context<never> =
                opened ?? (yield* builtFor(scope, needs?.layer ?? true));

            // A fiber of its own in the scope: what the work forks ends with it.
            const fiber = yield* Effect.forkIn(
                work.pipe(Effect.provideContext(Context.merge(services, own))),
                scope
            );

            const exit = yield* Fiber.await(fiber);

            // This wait was not interrupted, so an interruption here is the plugin's own: it must not pass for a
            // stop of the host. It is a failure of the part.
            return yield* Exit.isFailure(exit) &&
            Cause.hasInterruptsOnly(exit.cause)
                ? Effect.die(
                      hostError(
                          new Error("The plugin's Effect interrupted itself.")
                      )
                  )
                : exit;
        }).pipe(Scope.provide(scope));

    /** The span and the log annotation of one part's work, on the host's fiber. */
    const named = <A, E, R>(
        part: string,
        attributes: Readonly<Record<string, string>>,
        work: Effect.Effect<A, E, R>
    ) =>
        work.pipe(
            Effect.withSpan(`plugin.${name}.${part}`, {
                attributes: { plugin: name, ...attributes },
            }),
            Effect.annotateLogs({ plugin: name })
        );

    const run: PluginHost["run"] = (part, attributes, own, work, needs) =>
        Effect.suspend(() =>
            named(
                part,
                attributes,
                confined(
                    Effect.uninterruptibleMask((restore) =>
                        Effect.gen(function* () {
                            // The scope of this one run: what the work acquires, and the fibers it forks into it.
                            const scope = yield* Scope.make();

                            const exit = settled(
                                yield* Effect.exit(
                                    restore(worked(scope, own, work, needs))
                                ),
                                needs
                            );

                            // The finalizers have a deadline of their own: one that hangs does not hold the
                            // call past it. What the run answered is then not to be trusted: a release that
                            // did not end may have left its work half done, so the part fails, and a tool's
                            // outcome is unknown.
                            if (
                                yield* closed(
                                    scope,
                                    exit,
                                    part,
                                    FINALIZER_DEADLINE
                                )
                            )
                                return yield* Effect.die(
                                    hostError(
                                        new Error(
                                            `A finalizer of the plugin ${name} did not end in ${Duration.toSeconds(FINALIZER_DEADLINE)} seconds.`
                                        )
                                    )
                                );

                            return yield* exit;
                        })
                    )
                )
            )
        );

    const step: PluginHost["step"] = (work, needs) =>
        confined(
            Effect.map(Effect.exit(work), (exit) => settled(exit, needs))
        ).pipe(
            Effect.flatMap((exit) => exit),
            Effect.annotateLogs({ plugin: name })
        );

    const held: PluginHost["held"] = (part, attributes, own, work, needs) =>
        Effect.flatMap(heldScope(part), (scope) =>
            named(
                part,
                attributes,
                confined(
                    Effect.map(
                        Effect.exit(worked(scope, own, work, needs)),
                        (exit) => settled(exit, needs)
                    )
                )
            ).pipe(Effect.flatMap((exit) => exit))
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
        held,
        step,
        sync: (call) => apartSync(() => plain(call())),
        tools: new Map(),
    };

    hosts.add(host);

    return Object.freeze(host);
};

const hosts = new WeakSet<object>();

/** Whether a value is a host that `pluginHost` made, and not what a plugin's own code put in its place. */
export const isPluginHost = <Value>(
    value: Value
): value is Value & PluginHost => Predicate.isObject(value) && hosts.has(value);
