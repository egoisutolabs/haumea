// Owns discovery and front matter decoding of the setup's instruction documents.
import { Predicate, Schema } from "effect";
import { parse } from "effect/encoding/Yaml";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { definePlugin } from "../contribution.ts";
import { LOOSE, schemaFault } from "../fault.ts";
import { loadedPlugin, type LoadedPlugin } from "../loaded.ts";
import { type PluginSkill, Skill } from "../skills.ts";

const Header = Schema.Struct({
    name: Schema.String,
    description: Schema.String,
});

const missing = (error: Error): boolean =>
    "code" in error && error.code === "ENOENT";

/** Decode Agent Skills front matter. Extra fields, including allowed-tools, grant no authority. */
export const readSkill = (text: string): PluginSkill => {
    const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);

    if (match?.[1] === undefined)
        throw new TypeError(
            "A skill needs YAML front matter with name and description."
        );

    const front = parse(match[1]);
    const header = checked(Header, Predicate.isObject(front) ? front : {});

    const body = text.slice(match[0].length);

    const skill = checked(Skill, {
        ...header,
        description: header.description.trim().replace(/\s+/g, " "),
        text: body,
    });

    // A skill of the home is a file: its text is the fixed text that was checked.
    return { name: skill.name, description: skill.description, text: body };
};

/** The decoded value, or a failure whose message is one plain sentence. */
const checked = <A, V extends object>(
    schema: Schema.Codec<A, unknown>,
    value: V
): A => {
    const decoded = Schema.decodeUnknownResult(schema, LOOSE)(value);

    if (decoded._tag === "Failure")
        throw new TypeError(schemaFault(decoded.failure, value));

    return decoded.success;
};

/** Represent home guidance as one loaded contribution, even when no executable plugin exists. */
export const homeSkills = (config?: string): ReadonlyArray<LoadedPlugin> => {
    if (config === undefined) return [];
    const directory = join(dirname(config), "skills");
    let entries;

    try {
        entries = readdirSync(directory, { withFileTypes: true });
    } catch (error) {
        if (error instanceof Error && missing(error)) return [];
        throw error;
    }

    const skills: Array<PluginSkill> = [];

    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (!entry.isDirectory()) continue;
        const file = join(directory, entry.name, "SKILL.md");
        let text;

        try {
            text = readFileSync(file, "utf8");
        } catch (error) {
            if (error instanceof Error && missing(error)) continue;
            throw new Error(
                `Cannot read skill ${file}: ${error instanceof Error ? error.message : String(error)}`
            );
        }

        try {
            skills.push(readSkill(text));
        } catch (error) {
            throw new TypeError(
                `Cannot load skill ${file}: ${error instanceof Error ? error.message : String(error)}`
            );
        }
    }

    return skills.length === 0
        ? []
        : [
              loadedPlugin(
                  directory,
                  definePlugin({ name: "home skills", skills })
              ),
          ];
};
