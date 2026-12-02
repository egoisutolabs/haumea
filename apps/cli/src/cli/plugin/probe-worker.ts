// The worker of an isolated plugin check: validate selected plugins in a fresh module cache without starting their
// serving hooks. During an update it resolves a home's local plugin imports against the staged dependencies.
import { realpathSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";
import { Effect, Schema } from "effect";

// The modules of core are imported in the code below, after the hook of a checkout is registered, so this function
// gets `isPluginPath` from its caller.
/** Use the candidate tree for package imports made by local plugins and their local helpers. */
const stagedImports = (
    config: string,
    directory: string,
    isPluginPath: (name: string) => boolean
): void => {
    const home = dirname(config);

    if (realpathSync(home) === realpathSync(directory)) return;

    const prefixes = (path: string) =>
        [path, realpathSync(path)].map(
            (entry) => pathToFileURL(entry + sep).href
        );

    const homes = prefixes(home);
    const stages = prefixes(directory);
    const liveModules = homes.map((prefix) => `${prefix}node_modules/`);
    const parentURL = pathToFileURL(join(directory, "package.json")).href;
    registerHooks({
        resolve(specifier, context, next) {
            const parent = context.parentURL ?? "";

            const local =
                homes.some((prefix) => parent.startsWith(prefix)) &&
                !stages.some((prefix) => parent.startsWith(prefix));

            const resolved = next(
                specifier,
                local && !isPluginPath(specifier) && !URL.canParse(specifier)
                    ? { ...context, parentURL }
                    : context
            );

            if (
                (local || stages.some((prefix) => parent.startsWith(prefix))) &&
                liveModules.some((prefix) => resolved.url.startsWith(prefix))
            )
                throw new Error(
                    `The staged dependency tree is missing ${specifier}.`
                );

            return resolved;
        },
    });
};

// A checkout resolves core to source without selecting declaration files of dependencies.
if (import.meta.url.endsWith(".ts"))
    registerHooks({
        resolve(specifier, context, next) {
            return next(
                specifier,
                specifier.startsWith("@haumea/")
                    ? {
                          ...context,
                          conditions: ["types", ...context.conditions],
                      }
                    : context
            );
        },
    });

try {
    const { isPluginPath } = await import("@haumea/core/plugins/files.ts");

    const { loadPlugins } = await import("@haumea/core/plugins/load.ts");

    const { checkPluginTrust, trustFiles } =
        await import("@haumea/core/plugins/trust/runtime.ts");

    const { handedBy } = await import("@haumea/core/plugins/redact/handed.ts");

    const { partsLine } = await import("@haumea/core/plugins/loaded.ts");

    const request = Schema.decodeUnknownSync(
        Schema.Struct({
            config: Schema.String,
            directory: Schema.String,
            origins: Schema.Array(Schema.String),
            together: Schema.Boolean,
            layers: Schema.Boolean,
            settings: Schema.Record(
                Schema.String,
                Schema.Record(Schema.String, Schema.Json)
            ),
            missing: Schema.Record(Schema.String, Schema.Array(Schema.String)),
            references: Schema.Array(
                Schema.Struct({
                    name: Schema.String,
                    value: Schema.String,
                    path: Schema.Array(Schema.String),
                })
            ),
            sources: Schema.Record(
                Schema.String,
                Schema.Struct({ kind: Schema.String })
            ),
            reserved: Schema.Array(Schema.String),
        })
    )(workerData);

    const bundled = request.together
        ? (await import("../../bundled.ts")).BUNDLED
        : [];

    stagedImports(request.config, request.directory, isPluginPath);

    const entries = request.origins.map((origin) => ({
        origin,
        name: origin,
        disabled: false,
        file: isPluginPath(origin)
            ? resolve(request.config, "..", origin)
            : createRequire(join(request.directory, "package.json")).resolve(
                  origin
              ),
    }));

    // Update explicitly approves candidate packages; local files still need their existing approvals.
    const approved = new Set(
        request.directory === dirname(request.config)
            ? []
            : entries.flatMap((entry) =>
                  isPluginPath(entry.origin) ? [] : [entry.origin]
              )
    );

    const files = trustFiles(request.config, entries, approved);
    const warnings = checkPluginTrust(files);

    const plugins = await Effect.runPromise(
        loadPlugins({
            files,
            bundled,
            reserved: new Set(request.reserved),
            settings: request.settings,
            missing: request.missing,
            handed: handedBy(request.references, request.sources),
        })
    );

    // `haumea plugin check` of one plugin also renders its panels and reads its status once. An update's staged
    // check and the check of all plugins together do not: the first runs no more plugin code than a load, and
    // the second would say each thing twice.
    // The Layer of a plugin is built here once, in a scope that closes when the check ends, so that a Layer that
    // cannot build fails the check and the panels read the services they have when haumea serves. Its `start`
    // does not run. `--no-layers` skips the build: a real client then does not open for a check.
    const { displayReport } =
        await import("@haumea/core/plugins/testing/display.ts");

    const { openHost } = await import("@haumea/core/plugins/lifecycle.ts");

    const alone =
        !request.together && request.directory === dirname(request.config);

    const layered = plugins.flatMap((plugin) =>
        (plugin.hosts ?? []).flatMap((host) =>
            host.layered ? [{ plugin, host }] : []
        )
    );

    const shown = alone
        ? await Effect.runPromise(
              Effect.scoped(
                  Effect.gen(function* () {
                      if (request.layers)
                          for (const { plugin, host } of layered)
                              yield* openHost(plugin, host, "layer");

                      // Without its Layer a panel or a status would build one for itself: they are not read.
                      return yield* displayReport(
                          request.layers
                              ? plugins
                              : plugins.filter(
                                    (plugin) =>
                                        !(plugin.hosts ?? []).some(
                                            (host) => host.layered
                                        )
                                )
                      );
                  })
              )
          )
        : { failures: [], notes: [] };

    if (shown.failures.length > 0) throw new Error(shown.failures.join(" "));

    const layerNotes =
        !alone || layered.length === 0
            ? []
            : [
                  request.layers
                      ? "its Layer was built once for this check and closed"
                      : "its Layer was not built (--no-layers), so its panels and its status were not read",
              ];

    parentPort?.postMessage({
        ok: true,
        text: [
            ...warnings,
            ...plugins.map(partsLine),
            ...layerNotes,
            ...shown.notes,
        ].join("; "),
    });
} catch (error) {
    parentPort?.postMessage({
        ok: false,
        text: error instanceof Error ? error.message : String(error),
    });
}
