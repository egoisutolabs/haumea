// Manage the plugins of a setup: list their parts, write starters, and change configured packages.
import { listPlugins } from "./plugin/list.ts";
import { activatePlugin } from "./plugin/activation.ts";
import { pluginAction } from "./plugin/load.ts";
import { preparePluginTypes } from "./plugin/types.ts";
import type { Context } from "./context.ts";
import { usageProblem } from "./usage.ts";
import { newPlugin } from "./plugin/new.ts";
import { addPlugin, removePlugin } from "./plugin/install.ts";
import { checkPlugins } from "./plugin/check.ts";
import { testPlugins } from "./plugin/test.ts";
import { updatePlugins } from "./plugin/update.ts";
import { pluginSettingsCommand } from "./plugin/settings.ts";
import { pluginTrust, trustWrittenPlugin } from "./plugin/trust.ts";

/** Run the plugin command group with the host's reserved command names. */
export const plugin = async (
    context: Context,
    words: ReadonlyArray<string>,
    reserved: ReadonlySet<string>
): Promise<void> => {
    const [action, name, ...rest] = words;

    return pluginAction(async () => {
        if (action === "trust" && rest.length === 0)
            return pluginTrust(context, name);

        if (action === "check" && name === undefined)
            return checkPlugins(context, reserved);

        if (action === "check" && name === "--no-layers" && rest.length === 0)
            return checkPlugins(context, reserved, false);

        if (action === "set" || action === "unset" || action === "settings")
            return pluginSettingsCommand(context, action, words.slice(1));

        if (action === "test") return testPlugins(context, words.slice(1));

        if (action === "update" && rest.length === 0)
            return updatePlugins(context, name, reserved);

        if (action === "types" && name === undefined)
            return preparePluginTypes(context)();

        if (
            action === "list" &&
            (name === undefined || name === "--json") &&
            rest.length === 0
        ) {
            return listPlugins(context, reserved, name === "--json");
        }

        if (action === "new") {
            newPlugin(context, words.slice(1), reserved);

            if (!rest.includes("--package"))
                trustWrittenPlugin(
                    context,
                    `./plugins/${name}.${rest.includes("--ts") ? "ts" : "mjs"}`
                );

            return;
        }

        if (name !== undefined && rest.length === 0) {
            if (action === "add") {
                return trustWrittenPlugin(
                    context,
                    await addPlugin(context, name)
                );
            }

            if (action === "remove") return removePlugin(context, name);

            if (action === "enable" || action === "disable")
                return activatePlugin(
                    context,
                    name,
                    action === "enable",
                    reserved
                );
        }

        throw usageProblem(["plugin", ...words]);
    });
};
