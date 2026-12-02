// Owns the link from a loaded plugin to the redactors of its load. A loaded plugin is a plain object that many
// parts of the host pass on; the link lets each of them redact the plugin's texts without carrying the redactor.
// The entries go away with their plugin (a WeakMap).
import type { LoadedPlugin } from "../loaded.ts";
import type { Redactor } from "../redact.ts";

const redactors = new WeakMap<LoadedPlugin, Redactor>();
const spoken = new WeakMap<LoadedPlugin, Redactor>();

/** Keep the redactors a plugin was loaded with, for every later crossing of its texts. */
export const rememberRedactor = (
    plugin: LoadedPlugin,
    redact: Redactor,
    said: Redactor = redact
): void => {
    redactors.set(plugin, redact);
    spoken.set(plugin, said);
};

/** Read the redactor for this load, including plugin tests that have no application config. */
export const redactorOf = (plugin: LoadedPlugin): Redactor =>
    redactors.get(plugin) ?? ((text) => text);

/** Read the redactor of what this plugin's commands say and fail with: its own secrets and the stored ones. */
export const commandRedactorOf = (plugin: LoadedPlugin): Redactor =>
    spoken.get(plugin) ?? redactorOf(plugin);

const owners = new WeakMap<WeakKey, string>();

/** Keep which plugin a custom model belongs to, so a failure of the model can name it. */
export const rememberModelOwner = (model: WeakKey, plugin: string): void => {
    owners.set(model, plugin);
};

/** The name of the plugin that a model object came from, or nothing for a model of no loaded plugin. */
export const modelOwnerOf = (model: WeakKey): string | undefined =>
    owners.get(model);
