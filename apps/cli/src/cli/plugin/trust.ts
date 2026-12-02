// List and record approvals without importing plugins or resolving model secrets.
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, resolve } from "node:path";
import { isPluginPath, pluginEntries } from "@haumea/core/plugins/files.ts";
import {
    pluginTrustStatus,
    trustLockPath,
    trustPlugins,
} from "@haumea/core/plugins/trust.ts";
import { paths, Problem, setupOf, type Context } from "../context.ts";
import { pluginNames } from "./load.ts";

/** List approval status or trust one discovered origin, short filename, or all plugins. */
export const pluginTrust = (context: Context, name?: string): void => {
    const { config } = paths(context);
    const entries = pluginEntries(config, pluginNames(setupOf(context)), true);

    if (name === "--list") {
        for (const found of pluginTrustStatus(config, entries))
            context.say(
                `${found.status} ${found.entry.name} (${found.entry.origin})${found.files.length === 0 ? "" : `: ${found.files.join(", ")}`}`
            );

        if (entries.length === 0)
            context.say(
                "No setup plugins. Bundled plugins need no lock entry."
            );

        return;
    }

    const selected =
        name === undefined
            ? entries
            : entries.filter(
                  (entry) =>
                      entry.name === name ||
                      entry.origin === name ||
                      basename(entry.origin) === name ||
                      (isPluginPath(name) &&
                          entry.origin === resolve(dirname(config), name))
              );

    if (name !== undefined && selected.length !== 1)
        throw new Problem(
            `Expected one plugin named ${name}; found ${selected.length}. Use its file path or package name.`
        );
    trustPlugins(config, selected);
    context.say(
        `Trusted ${selected.length} plugin(s) in ${trustLockPath(config)}.`
    );
};

/** Record only what a successful install or starter wrote, when the operator already uses a lock. */
export const trustWrittenPlugin = (context: Context, origin: string): void => {
    const { config } = paths(context);

    if (!existsSync(trustLockPath(config))) return;

    const file = isPluginPath(origin)
        ? resolve(dirname(config), origin)
        : createRequire(config).resolve(origin);

    trustPlugins(config, [
        {
            origin: isPluginPath(origin) ? file : origin,
            name: origin,
            file,
            disabled: false,
        },
    ]);
};
