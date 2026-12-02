// Change plugin activation in the config while preserving installed files and packages.
import { basename, join } from "node:path";
import { disabledPlugins } from "@haumea/core/plugins/files.ts";
import { paths, Problem, setupOf, type Context } from "../context.ts";
import { BUNDLED } from "../../bundled.ts";
import { pluginInventory } from "./list.ts";
import { writeSetup } from "../setup-file.ts";

/** Enable or disable a plugin by its display name or stable origin. */
export const activatePlugin = async (
    context: Context,
    name: string,
    enabled: boolean,
    reserved: ReadonlySet<string>
): Promise<void> => {
    if (BUNDLED.some((entry) => entry.name === name))
        throw new Problem(
            `${name} is bundled with haumea and cannot be disabled. Turn off its Source instances with sources.<id>.enabled instead.`
        );
    const { config, directory } = paths(context);
    const disabled = disabledPlugins(config);

    // Re-enable without importing any plugin, including a broken installed plugin.
    const saved = disabled.filter(
        (entry) => entry.name === name || entry.origin === name
    );

    const matches =
        saved.length > 0
            ? saved.map((entry) => ({
                  ...entry,
                  id: entry.origin,
                  disabled: true,
              }))
            : (await pluginInventory(context, reserved)).filter(
                  (entry) =>
                      entry.name === name ||
                      entry.id === name ||
                      basename(entry.id) === name
              );

    if (matches.length !== 1)
        throw new Problem(
            matches.length === 0
                ? `No plugin ${name}. Use haumea plugin list.`
                : `More than one plugin matches ${name}. Use its full origin from haumea plugin list.`
        );
    const entry = matches[0];

    if (entry === undefined) return;

    if (entry.id === join(directory, "skills"))
        throw new Problem(
            "Home skills are instruction files. Remove or move their SKILL.md files, then restart."
        );

    if (BUNDLED.some((bundled) => bundled.name === entry.id))
        throw new Problem(
            `${name} is bundled with haumea and cannot be disabled. Turn off its Source instances with sources.<id>.enabled instead.`
        );

    if (enabled === !entry.disabled) {
        context.say(
            `${entry.name} is already ${enabled ? "enabled" : "disabled"}.`
        );

        return;
    }

    writeSetup(config, {
        ...setupOf(context),
        disabledPlugins: enabled
            ? disabled.filter((item) => item.origin !== entry.id)
            : [...disabled, { name: entry.name, origin: entry.id }],
    });
    context.say(
        `${enabled ? "Enabled" : "Disabled"} ${entry.name}. Restart haumea to apply it.`
    );
};
