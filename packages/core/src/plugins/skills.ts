// Owns skill validation, the catalog of guidance available to workers, and the combined prompt budget for
// skill and helper catalogs across plugins.
import { Context, Predicate, Schema } from "effect";
import type { Work } from "./work.ts";
import { agentsText, type PluginAgent } from "./agent.ts";
import type { LoadedPlugin } from "./loaded.ts";

/** A named instruction document. It grants no permission to call tools. */
export interface PluginSkill {
    readonly name: string;
    readonly description: string;
    /**
     * The instructions. A function is called when an agent asks for the skill, so the text is the one of that
     * moment: it has five seconds, and the same limit as a fixed text.
     */
    readonly text: string | (() => Work<string>);
}

/** How long a skill's text function may take, in seconds. */
export const SKILL_TEXT_DEADLINE = 5;

/** The maximum size of one skill's instruction text. */
export const MAX_SKILL_TEXT = 20_000;

/** Validate plugin skills and home skill bodies with the same limits. */
export const Skill = Schema.Struct({
    name: Schema.String.check(
        Schema.isPattern(/^[a-z0-9-]+$/),
        Schema.isTrimmed(),
        Schema.isMaxLength(64)
    ),
    description: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(1024),
        Schema.isPattern(/\S/)
    ),
    text: Schema.Union([
        Schema.String.check(Schema.isMaxLength(MAX_SKILL_TEXT)),
        Schema.declare(Predicate.isFunction, { expected: "a function" }),
    ]),
});

/** The setup's skills, captured once at startup. No skills in a host without a setup. */
export const Skills = Context.Reference<ReadonlyArray<PluginSkill>>(
    "haumea/Skills",
    { defaultValue: () => [] }
);

/** Advertise only names and one-line descriptions, never instruction bodies. */
export const skillsText = (skills: ReadonlyArray<PluginSkill>): string =>
    skills.length === 0
        ? ""
        : `Skills (guidance only; a skill gives you no permission. Tool calls still need Policy rules). Read the full text when needed with haumea_skill { name }:\n${skills.map((skill) => `- ${skill.name}: ${skill.description.replace(/\s+/g, " ").trim()}`).join("\n")}`;

// Owns the combined prompt budget for skill and helper catalogs across plugins.

const MAX_SKILLS = 64;
const MAX_AGENTS = 32;
const MAX_CATALOG = 16_384;

/** Refuse the plugin that exceeds a setup's count or rendered catalog budget. */
export const catalogProblem = (
    plugins: ReadonlyArray<LoadedPlugin>
): string | undefined => {
    const skills: PluginSkill[] = [];
    const agents: PluginAgent[] = [];

    for (const plugin of plugins) {
        const skillCount = skills.length + (plugin.skills?.length ?? 0);
        const agentCount = agents.length + (plugin.agents?.length ?? 0);

        if (skillCount > MAX_SKILLS)
            return `The plugin ${plugin.name} brings the setup to ${skillCount} skills; the limit is ${MAX_SKILLS}. Remove skills, or shorten the list of plugins.`;

        if (agentCount > MAX_AGENTS)
            return `The plugin ${plugin.name} brings the setup to ${agentCount} agent kinds; the limit is ${MAX_AGENTS}. Remove agent kinds, or shorten the list of plugins.`;
        skills.push(...(plugin.skills ?? []));
        agents.push(...(plugin.agents ?? []));

        const catalog = skillsText(skills).length + agentsText(agents).length;

        if (catalog > MAX_CATALOG)
            return `The plugin ${plugin.name} brings the list of skills and agent kinds in the worker prompt to ${catalog} characters; the limit is ${MAX_CATALOG}. Shorten the descriptions.`;
    }

    return undefined;
};
