// Owns the rule of who was handed which secret. The host removes a secret from what a party hands back only
// when the host handed that secret to that party. So a login that another plugin got from `env:` stays readable
// in this plugin's texts, and a plugin's own key never comes back out of it. Also here: the secrets one plugin
// holds while it loads, which grow in steps.
import { Predicate } from "effect";
import {
    type EnvReference,
    type PlacedReference,
    referencesUnder,
} from "../../app/config/env.ts";
import type { LoadedPlugin } from "../loaded.ts";
import { joinRedactors, pluginRedactor, type Redactor } from "../redact.ts";

/** The secrets that the host hands out, by party. */
export interface Handed {
    /**
     * What the config gives to the plugin of this name: its `pluginSettings` entry, and the `settings` of each
     * Source instance whose kind is one of `kinds`, the kinds that the plugin provides.
     */
    readonly plugin: (
        name: string,
        kinds: ReadonlyArray<string>
    ) => ReadonlyArray<EnvReference>;
    /** What a command of any plugin can read on top of that: a command gets every stored secret. */
    readonly command: ReadonlyArray<EnvReference>;
}

/** No config: nothing was handed to anyone. */
export const NOTHING_HANDED: Handed = { plugin: () => [], command: [] };

/** The kind of each Source instance of a config, by its id. */
export type SourceKinds = Readonly<Record<string, { readonly kind: string }>>;

/** Read who gets what from the placed env references of one config and its Source instances. */
export const handedBy = (
    references: ReadonlyArray<PlacedReference>,
    sources: SourceKinds,
    command: ReadonlyArray<EnvReference> = []
): Handed => ({
    plugin: (name, kinds) => [
        ...referencesUnder(references, ["pluginSettings", name]),
        ...Object.entries(sources).flatMap(([id, source]) =>
            kinds.includes(source.kind)
                ? referencesUnder(references, ["sources", id, "settings"])
                : []
        ),
    ],
    command,
});

/** The redactor of one tool server: the env values of its own entry in the config's `mcp` list. */
export const toolServerRedactor = (
    references: ReadonlyArray<PlacedReference>,
    index: number
): Redactor =>
    pluginRedactor(referencesUnder(references, ["mcp", String(index)]));

// The secrets that one plugin holds while it loads. They grow in steps: the settings the host gives it by
// name, then the settings of the Source instances of its kinds.

/** The secrets of one plugin's load, and the redactors made from them. */
export interface HandedSoFar {
    /** Add what the config gives to a plugin of this name. A name that is no text adds nothing. */
    readonly settings: <Name>(name: Name) => void;
    /** Add what the loaded plugin holds: its settings and the settings of its Sources. */
    readonly loaded: (plugin: LoadedPlugin) => void;
    /** The redactor of the plugin's own texts. */
    readonly redact: () => Redactor;
    /** The redactor of what a command of the plugin says: a command also reads every stored secret. */
    readonly command: () => Redactor;
}

/** Start with nothing handed. `handed` says what the config gives to a plugin by its name and Source kinds. */
export const handedSoFar = (handed: Handed): HandedSoFar => {
    let redact = pluginRedactor();

    const add = (name: string, kinds: ReadonlyArray<string>) => {
        redact = joinRedactors([
            redact,
            pluginRedactor(handed.plugin(name, kinds)),
        ]);
    };

    return {
        settings: (name) => {
            if (Predicate.isString(name)) add(name, []);
        },
        loaded: (plugin) => {
            add(
                plugin.name,
                plugin.sources.map((source) => source.kind)
            );
        },
        redact: () => redact,
        command: () => joinRedactors([redact, pluginRedactor(handed.command)]),
    };
};
