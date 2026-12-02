// `haumea plugin set`, `unset` and `settings`: the entry of one plugin in the config's `pluginSettings`, without
// editing the file by hand. A secret is never written as a value: it is stored with `haumea secret set` and named
// here as `env:NAME`. A new entry is checked against the plugin's own settings before it is written.
import { resolveEnv } from "@haumea/core/app/config/env.ts";
import { knownSettings } from "@haumea/core/app/config/settings.ts";
import { type JsonSchema, Predicate, Schema } from "effect";
import { paths, Problem, setupOf, type Context } from "../context.ts";
import {
    Fields,
    fieldsAt,
    storedSecrets,
    withStoredSecrets,
    writeSetup,
} from "../setup-file.ts";
import { assignmentOf, looksSecret, withValue } from "../setup-values.ts";
import { meantText, usageProblem } from "../usage.ts";
import { pluginsOf } from "./load.ts";

const isFields = Schema.is(Fields);

/** The plugin of this name as the listing knows it. No such plugin is a Problem that names the plugins. */
const pluginNamed = async (context: Context, name: string) => {
    const plugins = await pluginsOf(context);
    const found = plugins.find((plugin) => plugin.name === name);

    if (found === undefined) {
        const names = plugins.flatMap((plugin) =>
            plugin.bundled === true ? [] : [plugin.name]
        );

        throw new Problem(
            `No plugin ${name}.${meantText(name, names, "haumea plugin set ")} The plugins of this setup: ${names.join(", ") || "none"}.`
        );
    }

    return found;
};

/**
 * What the plugin's own settings say of an entry: every fault in a plain sentence, the secrets the entry names
 * that have no value yet, or that the plugin takes no settings. `checked` is false when nothing could be asked.
 */
const examined = async (context: Context, name: string, entry: Fields) => {
    const plugin = await pluginNamed(context, name);
    const { directory } = paths(context);
    const secrets = withStoredSecrets(context.env, directory);
    const unset = [...new Set(resolveEnv(entry, secrets).missing)];

    if (plugin.settingsFaults === undefined)
        return { checked: false, faults: [], unset, takesNone: true };

    // A secret that is not stored yet stands in as a text, so that the other settings are still checked.
    const resolved = resolveEnv(entry, {
        ...secrets,
        ...Object.fromEntries(unset.map((secret) => [secret, "not-set-yet"])),
    });

    return isFields(resolved.value)
        ? {
              checked: true,
              faults: plugin.settingsFaults(resolved.value),
              unset,
              takesNone: false,
          }
        : { checked: false, faults: [], unset, takesNone: false };
};

const entryOf = (context: Context, name: string): Fields => {
    const all = fieldsAt(setupOf(context), "pluginSettings");

    return Object.hasOwn(all, name) ? fieldsAt(all, name) : {};
};

const write = (context: Context, name: string, entry: Fields): void => {
    const setup = setupOf(context);
    const { [name]: _earlier, ...others } = fieldsAt(setup, "pluginSettings");

    const all =
        Object.keys(entry).length === 0 ? others : { ...others, [name]: entry };

    const { pluginSettings: _settings, ...rest } = setup;

    writeSetup(
        paths(context).config,
        Object.keys(all).length === 0 ? rest : { ...setup, pluginSettings: all }
    );
};

/** Refuse an entry the plugin's settings do not take, with every fault. Answers the lines to say after a write. */
const checkedBeforeWrite = async (
    context: Context,
    name: string,
    entry: Fields
): Promise<ReadonlyArray<string>> => {
    const found = await examined(context, name, entry);

    if (found.faults.length > 0)
        throw new Problem(
            [
                `Not written: the plugin ${name} does not take these settings.`,
                ...found.faults.map((fault) => `  ${fault}`),
                "Give every setting it needs in one command: haumea plugin set <name> key=value key=value",
            ].join("\n")
        );

    return [
        ...(found.takesNone && Object.keys(entry).length > 0
            ? [
                  `Note: the plugin ${name} declares no settings (it does not use \`haumea.configure\`), so it does not read this entry.`,
              ]
            : []),
        ...found.unset.map(
            (secret) =>
                `The secret ${secret} has no value yet: haumea secret set ${secret}`
        ),
        ...(found.checked ? [`The plugin ${name} takes these settings.`] : []),
    ];
};

const set = async (
    context: Context,
    name: string,
    items: ReadonlyArray<string>
): Promise<void> => {
    let entry = entryOf(context, name);

    for (const item of items) {
        const { key, value } = assignmentOf(item, ["plugin", "set"]);

        entry = withValue(
            entry,
            key.split("."),
            value,
            `pluginSettings.${name}.${key.split(".")[0] ?? ""}`
        );
    }

    const after = await checkedBeforeWrite(context, name, entry);

    write(context, name, entry);
    context.say(
        [
            `Wrote ${items.length === 1 ? "the setting" : `${items.length} settings`} of the plugin ${name} to ${paths(context).config}: ${items.map((item) => item.slice(0, item.indexOf("="))).join(", ")}. A haumea that runs reads them at its next start.`,
            ...after,
        ].join("\n")
    );
};

const unset = async (
    context: Context,
    name: string,
    key: string
): Promise<void> => {
    const before = entryOf(context, name);

    const entry = withValue(
        before,
        key.split("."),
        undefined,
        `pluginSettings.${name}.${key.split(".")[0] ?? ""}`
    );

    if (JSON.stringify(entry) === JSON.stringify(before))
        throw new Problem(
            `The plugin ${name} has no setting \`${key}\`. Its settings: ${Object.keys(before).join(", ") || "none"}.`
        );

    const after = await checkedBeforeWrite(context, name, entry);

    write(context, name, entry);
    context.say(
        [
            `Removed the setting \`${key}\` of the plugin ${name} from ${paths(context).config}. A haumea that runs reads the config at its next start.`,
            ...after,
        ].join("\n")
    );
};

/** The entry as it may be shown: a plain value under a key that names a secret is not printed. */
const shown = (value: Schema.Json, key = ""): Schema.Json => {
    if (isFields(value))
        return Object.fromEntries(
            Object.entries(value).map(([name, inner]) => [
                name,
                shown(inner, name),
            ])
        );

    return Predicate.isString(value) &&
        looksSecret(key) &&
        !value.startsWith("env:") &&
        !value.startsWith("env?:")
        ? "(a plain value, not shown: store it with `haumea secret set NAME` and name it as env:NAME)"
        : value;
};

/**
 * Every setting the plugin's Schema knows, one line each: its type, whether the plugin needs it, and whether the
 * config has it. Nothing for a plugin whose settings have no JSON Schema.
 */
const knownLines = (
    schema: JsonSchema.JsonSchema | undefined,
    entry: Fields
): ReadonlyArray<string> => {
    const rows = schema === undefined ? [] : knownSettings(schema, entry);

    if (rows.length === 0) return [];

    const wide = (texts: ReadonlyArray<string>) =>
        Math.max(...texts.map((text) => text.length));

    const keys = wide(rows.map((row) => row.key));
    const types = wide(rows.map((row) => row.type));

    return [
        "The settings it knows:",
        ...rows.map(
            (row) =>
                `  ${row.key.padEnd(keys)}  ${row.type.padEnd(types)}  ${row.required ? "required" : "optional"}  ${row.set ? "set" : "not set"}`
        ),
    ];
};

const settings = async (context: Context, name: string): Promise<void> => {
    const entry = entryOf(context, name);
    const found = await examined(context, name, entry);
    const plugin = await pluginNamed(context, name);
    const stored = storedSecrets(paths(context).directory);

    const secrets = [
        ...new Set(
            JSON.stringify(entry).match(/env\??:[A-Za-z_][A-Za-z0-9_]*/g) ?? []
        ),
    ].map((reference) => reference.replace(/^env\??:/, ""));

    context.say(
        [
            Object.keys(entry).length === 0
                ? `The plugin ${name} has no settings in the config (\`pluginSettings.${name}\`).`
                : `The settings of the plugin ${name} (\`pluginSettings.${name}\`):\n${JSON.stringify(shown(entry), null, 4)}`,
            ...knownLines(plugin.settingsSchema, entry),
            ...secrets.map(
                (secret) =>
                    `  secret ${secret}: ${(context.env[secret] ?? stored.get(secret) ?? "").trim() === "" ? `not set (haumea secret set ${secret})` : "set"}`
            ),
            ...(found.takesNone
                ? [
                      `The plugin ${name} declares no settings (it does not use \`haumea.configure\`).`,
                  ]
                : []),
            ...(found.checked && found.faults.length === 0
                ? [`The plugin ${name} takes these settings.`]
                : []),
            ...(found.faults.length === 0
                ? []
                : [
                      `The plugin ${name} does not take these settings:`,
                      ...found.faults.map((fault) => `  ${fault}`),
                  ]),
            `Change one: haumea plugin set ${name} key=value. Remove one: haumea plugin unset ${name} key.`,
        ].join("\n")
    );
};

/** Run `plugin set`, `plugin unset` or `plugin settings`. */
export const pluginSettingsCommand = (
    context: Context,
    action: "set" | "unset" | "settings",
    words: ReadonlyArray<string>
): Promise<void> => {
    const [name, ...rest] = words;

    if (name === undefined)
        throw usageProblem(["plugin", action], "Say which plugin.");

    if (action === "set" && rest.length > 0) return set(context, name, rest);

    const [key] = rest;

    if (action === "unset" && key !== undefined && rest.length === 1)
        return unset(context, name, key);

    if (action === "settings" && rest.length === 0)
        return settings(context, name);

    throw usageProblem(["plugin", action, ...words]);
};
