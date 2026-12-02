// What Ask can do in this installation, said honestly: which model answers a person's message, and the tools it
// may call with the tier each one gets. When the offline rule model answers, a person must type its one syntax:
// then the answer holds that syntax and examples that run here, made from the tools and their argument schemas.
import { Predicate } from "effect";
import type { AgentTool } from "../../agent/tool.ts";
import type { PolicyConfig, ToolTier } from "../../core/policy/config.ts";
import { toolRule } from "../../core/policy/tools.ts";
import { argumentFacts } from "../../executor/guard.ts";
import {
    OFFLINE_MODEL,
    OFFLINE_SYNTAX,
} from "../../plugins/testing/offline-model.ts";

/** One argument of a tool, as its JSON Schema names it. */
export interface ToolArgument {
    readonly name: string;
    /** The JSON Schema type, such as `string`. Empty when the schema names none. */
    readonly type: string;
    readonly required: boolean;
}

/** A message a person can send as it stands, with what happens then. */
export interface Example {
    /** The message, in the syntax of the model that answers. */
    readonly text: string;
    readonly tool: string;
    /** The tier the Policy gives this call now. Never `deny`: such a call is no example. */
    readonly tier: Exclude<ToolTier, "deny">;
}

/** What Ask says about itself. */
export interface Capability {
    readonly model: {
        /** The worker model of the config, such as `gpt-5` or `plugin:offline`. */
        readonly name: string;
        /** The offline rule model answers: no model reads a sentence, a person types `syntax`. */
        readonly rules: boolean;
    };
    /** The one syntax the rule model follows. Absent with a real model. */
    readonly syntax?: string;
    /** Up to three messages that run here now. With a real model there are none: a person writes a sentence. */
    readonly examples: ReadonlyArray<Example>;
    /** The tools the agent may be given, each with the tier of the call of the example arguments. */
    readonly tools: ReadonlyArray<{
        readonly name: string;
        readonly description: string;
        readonly tier: ToolTier;
        readonly arguments: ReadonlyArray<ToolArgument>;
    }>;
}

const EXAMPLES = 3;

type Json = AgentTool["parameters"][string];

const record = (value: Json | undefined): Readonly<Record<string, Json>> =>
    // SAFETY: a JSON value that is an object and no array is a record of JSON values.
    Predicate.isObject(value) && !Array.isArray(value)
        ? (value as Readonly<Record<string, Json>>)
        : {};

const texts = (value: Json | undefined): ReadonlyArray<string> =>
    Array.isArray(value) ? value.filter(Predicate.isString) : [];

/** The arguments a tool's schema names, the required ones first. */
export const argumentsOf = (
    parameters: AgentTool["parameters"]
): ReadonlyArray<ToolArgument> => {
    const required = new Set(texts(parameters["required"]));

    return Object.entries(record(parameters["properties"]))
        .map(([name, schema]) => {
            const type = record(schema)["type"];

            return {
                name,
                type: Predicate.isString(type) ? type : "",
                required: required.has(name),
            };
        })
        .sort((left, right) => Number(right.required) - Number(left.required));
};

// A value that fits one argument: what the schema offers itself (`enum`, `default`, `examples`), else a plain
// value of the type.
const sample = (schema: Readonly<Record<string, Json>>): Json => {
    const offered = [
        ...(Array.isArray(schema["enum"]) ? schema["enum"] : []),
        ...(schema["default"] === undefined ? [] : [schema["default"]]),
        ...(Array.isArray(schema["examples"]) ? schema["examples"] : []),
    ][0];

    if (offered !== undefined) return offered;

    if (schema["type"] === "number" || schema["type"] === "integer") return 1;

    if (schema["type"] === "boolean") return true;

    if (schema["type"] === "array") return [];

    if (schema["type"] === "object") return {};

    return "hello";
};

/**
 * Arguments that fit a tool's schema: every required argument, or the first argument of a schema that requires
 * none, so the call shows what an argument looks like.
 */
export const exampleArguments = (
    parameters: AgentTool["parameters"]
): Readonly<Record<string, Json>> => {
    const properties = record(parameters["properties"]);
    const required = texts(parameters["required"]);

    const names =
        required.length > 0 ? required : Object.keys(properties).slice(0, 1);

    return Object.fromEntries(
        names.map((name) => [name, sample(record(properties[name]))])
    );
};

// A person tries the call that asks nothing first, then one that writes, then one that asks for an Approval.
const ORDER: ReadonlyArray<ToolTier> = ["read", "auto", "confirm"];

/** What Ask can do under this Policy with these tools. `worker` is the config's worker model. */
export const capabilityOf = (
    worker: string,
    policy: PolicyConfig,
    tools: ReadonlyArray<AgentTool>
): Capability => {
    const rules = worker === `plugin:${OFFLINE_MODEL}`;

    const listed = tools.map((tool) => {
        const args = exampleArguments(tool.parameters);

        return {
            tool,
            args,
            // A person asked for the work in Ask, so the tier is the rule's own.
            tier:
                toolRule(policy, {
                    tool: tool.name,
                    args: argumentFacts(args),
                })?.tier ?? ("deny" as const),
        };
    });

    // One example of each tier first, so the three show a call that runs and one that asks.
    const runnable = listed.flatMap((entry) =>
        entry.tier === "deny" ? [] : [{ ...entry, tier: entry.tier }]
    );

    const firsts = ORDER.flatMap((tier) =>
        runnable.filter((entry) => entry.tier === tier).slice(0, 1)
    );

    const chosen = [
        ...firsts,
        ...runnable.filter((entry) => !firsts.includes(entry)),
    ].slice(0, EXAMPLES);

    const listing = listed.map((entry) => ({
        name: entry.tool.name,
        description: entry.tool.description.slice(0, 300),
        tier: entry.tier,
        arguments: argumentsOf(entry.tool.parameters),
    }));

    if (!rules)
        return { model: { name: worker, rules }, examples: [], tools: listing };

    return {
        model: { name: worker, rules },
        syntax: OFFLINE_SYNTAX,
        examples: chosen.map((entry) => ({
            text: `call ${entry.tool.name} ${JSON.stringify(entry.args)}`,
            tool: entry.tool.name,
            tier: entry.tier,
        })),
        tools: listing,
    };
};
