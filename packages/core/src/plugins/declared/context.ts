// Owns the context of a plugin's Effect: the one list of what a plugin's fiber is made with. The host builds it
// new for each run, from its own context: the defaults of Effect itself, the host's observability behind
// redacting wrappers, an HTTP client, and the plugin's own data and settings. Nothing else of the host passes:
// not the Engine, the state, the Policy, the Toolbox, the Journal, the Outbox, the Inbox or another plugin's
// service. A part gets more only by name, from the code that runs it: the facts of its call, and for a full
// Source the Inbox and the router of its own routes (`source.ts`).
import {
    Clock,
    Console,
    Context,
    Effect,
    Layer,
    Logger,
    Random,
    References,
    Scheduler,
    Tracer,
} from "effect";
import { FetchHttpClient, HttpClient } from "effect/http";
import type { PluginData as DataDirectory } from "../data.ts";
import type { Redactor } from "../redact.ts";
import type { Erased } from "./apart.ts";
import {
    redactingConsole,
    redactingLogger,
    redactingParent,
    redactingTracer,
} from "./observed.ts";
import { PluginData, PluginDataError, type PluginStore } from "./services.ts";

/**
 * The host's own services that pass to a plugin's fiber as they are: time, randomness, the scheduler, the
 * settings of the log and of tracing, and the HTTP client. Each is a default of Effect itself or read-only.
 */
const KEPT: ReadonlyArray<string> = [
    Clock.Clock.key,
    Scheduler.Scheduler.key,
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
    Tracer.MinimumTraceLevel.key,
    Tracer.CurrentTraceLevel.key,
    Tracer.DisablePropagation.key,
    HttpClient.HttpClient.key,
    FetchHttpClient.Fetch.key,
];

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

/** What one plugin's host gives to the context of its plugin's fibers. */
export interface Confinement {
    /** The plugin's redactor, read at each use: the loader binds it after the host was made. */
    readonly redact: Redactor;
    readonly data: () => DataDirectory;
    /** The plugin's decoded settings as a service, when it has them. */
    readonly settings: Context.Context<never> | undefined;
}

/** The wrappers of one plugin's host over the host's loggers, tracers and consoles: one for each, kept. */
export interface Wrappers {
    readonly logger: (
        given: Logger.Logger<unknown, unknown>
    ) => Logger.Logger<unknown, unknown>;
    readonly tracer: (given: Tracer.Tracer) => Tracer.Tracer;
    readonly console: (given: Console.Console) => Console.Console;
}

/** One wrapper for each logger, tracer and console of the host, so that a run does not make them again. */
export const wrappers = (redact: Redactor): Wrappers => {
    const kept = <Given extends object>(wrap: (given: Given) => Given) => {
        const made = new WeakMap<Given, Given>();

        return (given: Given): Given => {
            const found = made.get(given) ?? wrap(given);

            made.set(given, found);

            return found;
        };
    };

    return {
        logger: kept((given) => redactingLogger(given, redact)),
        tracer: kept((given) => redactingTracer(given, redact)),
        console: kept((given) => redactingConsole(given, redact)),
    };
};

/**
 * The whole context of one plugin's fiber, made from the context of the host's fiber that runs the part: what
 * is kept of the host's, the host's observability behind the plugin's redactor, then the plugin's own.
 */
export const confinedContext = (
    host: Context.Context<never>,
    confinement: Confinement,
    wrap: Wrappers
): Context.Context<Erased> => {
    const kept = new Map<string, unknown>();

    for (const key of KEPT)
        if (host.mapUnsafe.has(key)) kept.set(key, host.mapUnsafe.get(key));

    if (!kept.has(HttpClient.HttpClient.key))
        for (const [key, client] of defaultClient().mapUnsafe)
            kept.set(key, client);

    const parent = Context.getOption(host, Tracer.ParentSpan);

    let context: Context.Context<Erased> = Context.makeUnsafe<Erased>(
        kept
    ).pipe(
        Context.add(
            Logger.CurrentLoggers,
            new Set(
                [...Context.get(host, Logger.CurrentLoggers)].map(wrap.logger)
            )
        ),
        // The console of Effect is the console of Node by default: a plugin's `Console.log` is redacted too.
        Context.add(
            Console.Console,
            wrap.console(Context.get(host, Console.Console))
        ),
        Context.add(PluginData, dataService(confinement.data())),
        Context.merge(confinement.settings ?? Context.empty())
    );

    // Without a tracer of the host, Effect's own makes spans that nobody reads: there is nothing to redact.
    if (host.mapUnsafe.has(Tracer.Tracer.key))
        context = Context.add(
            context,
            Tracer.Tracer,
            wrap.tracer(Context.get(host, Tracer.Tracer))
        );

    if (parent._tag === "Some")
        context = Context.add(
            context,
            Tracer.ParentSpan,
            redactingParent(parent.value, confinement.redact)
        );

    return context;
};
