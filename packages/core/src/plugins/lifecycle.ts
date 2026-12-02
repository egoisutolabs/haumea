// Owns the plugin lifetime: open each plugin's Layer and run its scoped start once before serving, in order and
// with a deadline; close the opened ones when the serving scope closes, also when a later one failed; and start
// the activity notices after them.
import { Cause, Duration, Effect, Layer, Scope } from "effect";
import { PluginActivity } from "./activity.ts";
import type { PluginHost } from "./declared/host.ts";
import type { LoadedPlugin } from "./loaded.ts";
import { PluginError, Plugins } from "./load.ts";
import { redactorOf } from "./redact/registry.ts";
import { causeText } from "./work.ts";

const START_DEADLINE = Duration.seconds(30);
const STOP_DEADLINE = Duration.seconds(5);

/** Open each plugin once per serving scope. A plugin that does not open prevents the server from opening. */
export const PluginLifecycle = Layer.effectDiscard(
    Effect.gen(function* () {
        for (const plugin of yield* Plugins)
            for (const host of plugin.hosts ?? [])
                if (host.opens) yield* openHost(plugin, host);
    })
);

/** Start plugins before the application, then stop the feed before closing their clients. */
export const PluginServing = PluginActivity.pipe(
    Layer.provide(PluginLifecycle)
);

/**
 * Build the Layer of a plugin and run its scoped start, in a scope of the plugin's own inside the caller's: the
 * finalizers run when that scope closes, last one first, within the stop's deadline. A Layer or a start that
 * fails, dies or is late is one error that names the plugin and the part, with the plugin's secrets replaced.
 * `plugin check` opens a plugin through this too, in a scope it closes at once.
 */
export const openHost = (
    plugin: LoadedPlugin,
    host: PluginHost,
    only?: "layer"
) =>
    Effect.gen(function* () {
        const scope = yield* Scope.fork(yield* Scope.Scope);

        // Added first, so it runs when the plugin's scope is closed: each close has the stop's deadline.
        yield* Effect.addFinalizer((exit) =>
            Scope.close(scope, exit).pipe(
                Effect.timeout(STOP_DEADLINE),
                // A finalizer that fails, dies or hangs is logged, so the other plugins still close.
                Effect.catchCause((cause) =>
                    Effect.logWarning("a plugin's stop failed", {
                        plugin: plugin.name,
                        error: redactorOf(plugin)(String(Cause.squash(cause))),
                    })
                ),
                Effect.interruptible
            )
        );

        yield* host
            .open(undefined, only)
            .pipe(Scope.provide(scope), Effect.timeout(START_DEADLINE));
    }).pipe(
        Effect.mapError(
            (error) =>
                new PluginError({
                    message: Cause.isTimeoutError(error)
                        ? `The plugin ${plugin.name} did not start: it was not ready after ${Duration.toSeconds(START_DEADLINE)} seconds`
                        : // The host's own sentence: it names the plugin and the part, without the plugin's secrets.
                          redactorOf(plugin)(causeText(error)),
                })
        )
    );
