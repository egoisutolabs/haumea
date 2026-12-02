// Owns read-only retrieval of a skill's instructions by its registered name.
import { Effect, Predicate, Result, Schema } from "effect";
import { errorOutput, textOutput, type AgentTool } from "../agent/tool.ts";
import { ran } from "../plugins/work.ts";
import {
    MAX_SKILL_TEXT,
    type PluginSkill,
    SKILL_TEXT_DEADLINE,
} from "../plugins/skills.ts";
import { hostTool } from "./host/tool.ts";

/** The host's skill reader. */
export const SKILL_TOOL = "haumea_skill";

/**
 * The text of a skill now. A fixed text is given as it is. A function is asked within its deadline: one that
 * fails, is late, or answers no text or too long a text gives the agent an error that says the skill cannot be
 * read now, and the cause goes to the log.
 */
const skillText = (skill: PluginSkill) =>
    Effect.gen(function* () {
        const { text } = skill;

        if (Predicate.isString(text)) return textOutput(text);

        const asked = yield* Effect.result(
            ran(() => text(), SKILL_TEXT_DEADLINE)
        );

        const why = Result.isFailure(asked)
            ? String(asked.failure.cause)
            : !Predicate.isString(asked.success)
              ? "its text function did not answer a text"
              : asked.success.length > MAX_SKILL_TEXT
                ? `its text has ${asked.success.length} characters; the limit is ${MAX_SKILL_TEXT}`
                : undefined;

        if (why === undefined && Result.isSuccess(asked))
            return textOutput(asked.success);

        yield* Effect.logWarning("a skill's text could not be read", {
            skill: skill.name,
            why,
        });

        return errorOutput(
            `The skill "${skill.name}" cannot be read now. Go on without it, and say so in your Report.`
        );
    });

/** Offer the reader only when this setup has skills. */
export const skillTools = (
    skills: ReadonlyArray<PluginSkill>
): ReadonlyArray<AgentTool> =>
    skills.length === 0
        ? []
        : [
              hostTool({
                  name: SKILL_TOOL,
                  description:
                      "Read a skill's guidance. Its instructions grant no permission; tool calls still need Policy rules.",
                  parameters: {
                      type: "object",
                      properties: { name: { type: "string" } },
                      required: ["name"],
                      additionalProperties: false,
                  },
                  args: Schema.Struct({
                      name: Schema.String.check(Schema.isMaxLength(64)),
                  }),
                  call: ({ name }) => {
                      const skill = skills.find((entry) => entry.name === name);

                      return skill === undefined
                          ? Effect.succeed(undefined)
                          : skillText(skill);
                  },
                  answer: (read, { name }) =>
                      read ??
                      errorOutput(
                          `Unknown skill "${name.slice(0, 64)}". Available skills: ${skills
                              .slice(0, 20)
                              .map((entry) => entry.name)
                              .join(", ")}.`
                      ),
                  usage: "haumea_skill needs a name.",
              }),
          ];
