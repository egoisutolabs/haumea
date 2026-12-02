// Owns what a plugin adds, as a person reads it: one compact line for its row, and the parts by kind for its
// detail. A part the plugin does not have is left out of both.
import { type PluginView } from "@/lib/api/plugins";

/** The kinds of parts a plugin can add, each with its word for one and for more. */
export const PART_KINDS = [
    ["sources", "Source kind", "Source kinds"],
    ["tools", "tool", "tools"],
    ["hooks", "hook", "hooks"],
    ["commands", "command", "commands"],
    ["skills", "skill", "skills"],
    ["agents", "helper agent", "helper agents"],
    ["models", "model", "models"],
    ["panels", "panel", "panels"],
] as const;

export type PartKind = (typeof PART_KINDS)[number][0];

/** The names of a plugin's parts of one kind. */
export const namesOf = (plugin: PluginView, kind: PartKind): string[] =>
    kind === "panels"
        ? (plugin.panels ?? []).map((panel) => panel.title)
        : (plugin[kind] ?? []);

/** The parts without a name of their own: the plugin has them or not. */
export const unnamedOf = (plugin: PluginView): string[] => [
    ...(plugin.hasNotes ? ["notes for the agents"] : []),
    ...(plugin.status.length > 0 ? ["status rows"] : []),
    ...(plugin.hasStart === true ? ["a step at start"] : []),
];

/** What a plugin adds, in one line: `2 tools, 1 hook, 1 panel`. */
export const addsLine = (plugin: PluginView): string => {
    const counted = PART_KINDS.flatMap(([kind, one, more]) => {
        const count = namesOf(plugin, kind).length;

        return count === 0 ? [] : [`${count} ${count === 1 ? one : more}`];
    });

    const all = [...counted, ...unnamedOf(plugin)];

    return all.length === 0 ? "It adds nothing to haumea." : all.join(", ");
};
