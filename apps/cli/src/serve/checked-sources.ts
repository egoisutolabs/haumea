// The check of each Source's settings before a haumea starts on them: `haumea serve` and `haumea ask` stop with
// the config mistakes in plain lines, as every command says them, before a Source is loaded.
import { ConfigFileError } from "@haumea/core/app/config.ts";
import { sourceSettingsProblem } from "@haumea/core/app/config/settings.ts";
import { configPath } from "@haumea/core/app/home.ts";
import { KINDS } from "@haumea/core/sources/catalog.ts";
import { PluginKinds } from "@haumea/core/sources/registry.ts";
import { Effect, Layer } from "effect";

/** Stop the start when the settings of a Source do not fit its kind. Needs the plugins' kinds. */
export const CheckedSources = Layer.effectDiscard(
    Effect.gen(function* () {
        const message = sourceSettingsProblem(
            configPath(process.env, process.cwd()),
            [...KINDS, ...(yield* PluginKinds)]
        );

        if (message !== undefined) yield* new ConfigFileError({ message });
    })
);
