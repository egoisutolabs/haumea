// Owns the check of what a plugin answered, before any of it is used. A plugin is often JavaScript, so no
// compiler read it: a part with a missing field or a misspelled one stops the start, and not the first call of it.
// `Parts` is strict: a new field of `haumea.plugin({ ... })` must be added here too.
import { Predicate, Schema } from "effect";
import type { SourceKind } from "../sources/kind.ts";
import { PluginAgent } from "./agent.ts";
import { type Contribution, isBound, TAG } from "./contribution.ts";
import { isPluginHost } from "./declared/host.ts";
import { LOOSE, schemaFault, schemaFaults, STRICT } from "./fault.ts";
import { toolFault } from "./tool.ts";
import { PluginModel } from "./models.ts";
import { Panel } from "./panel.ts";
import { Skill } from "./skills.ts";

const Callable = Schema.declare(Predicate.isFunction, {
    expected: "a function",
});

const Source = Schema.Struct({
    kind: Schema.String,
    description: Schema.String,
    setup: Schema.optional(Callable),
    load: Callable,
});

/** A tool as `haumea.tool` makes it. */
const Tool = Schema.Struct({
    name: Schema.String,
    description: Schema.String,
    parameters: Schema.Record(Schema.String, Schema.Unknown),
    readOnlyHint: Schema.Boolean,
    reconcile: Schema.optional(Callable),
    run: Callable,
});

const Hooks = Schema.Struct({
    toolCall: Schema.optional(Callable),
    toolResult: Schema.optional(Callable),
    activity: Schema.optional(Callable),
});

const Command = Schema.Struct({
    name: Schema.String,
    description: Schema.String,
    run: Callable,
});

const Parts = Schema.Struct({
    _tag: Schema.Literal(TAG),
    name: Schema.optional(Schema.String),
    notes: Schema.optional(Schema.Union([Schema.String, Callable])),
    skills: Schema.optional(Schema.Array(Skill)),
    api: Schema.optional(Schema.Number),
    // The Layer and the scoped start are parts an author writes: `haumea.plugin` took them into the host.
    layer: Schema.optional(Schema.Never),
    start: Schema.optional(Schema.Never),
    status: Schema.optional(Callable),
    panels: Schema.optional(Schema.Array(Panel)),
    sources: Schema.optional(Schema.Array(Schema.Unknown)),
    tools: Schema.optional(Schema.Array(Tool)),
    hooks: Schema.optional(Hooks),
    commands: Schema.optional(Schema.Array(Command)),
    models: Schema.optional(Schema.Array(PluginModel)),
    agents: Schema.optional(Schema.Array(PluginAgent)),
});

/** A Source kind can be an object of a class with fields of its own: only what the contract names is checked. */
const checkSource = Schema.decodeUnknownResult(Source, LOOSE);

/**
 * The faults of the tools as `haumea.tool` made them: one without a name, told with its place in the list, and
 * one whose definition was wrong, told with its own sentence.
 */
const toolFaults = (
    tools: ReadonlyArray<{ readonly name: string }>,
    given: ReadonlyArray<unknown>
): ReadonlyArray<string> =>
    tools.flatMap((tool, index) => {
        if (tool.name === "")
            return [
                `\`tools[${index}]\` has no \`name\`. Give it one, such as name: "team_ping".`,
            ];

        const made = given[index];

        const fault = Predicate.isObject(made) ? toolFault(made) : undefined;

        return fault === undefined ? [] : [fault];
    });

const sourceFault = <K extends object>(kind: K): string | undefined => {
    const checked = checkSource(kind);

    return checked._tag === "Success"
        ? undefined
        : schemaFault(checked.failure, kind);
};

const PARTS = "the parts of `haumea.plugin({ ... })` cannot be used: ";

/** A fault that names its place in the parts gets the words before it; a tool's own sentence stands alone. */
const placed = (fault: string): string =>
    fault.startsWith("`tools[") ? `${PARTS}${fault}` : fault;

/**
 * Why one answered part cannot be used: every fault of it, or none. Each message names the place of the fault as
 * the author wrote it, such as `tools[0].run`. A field that no part has is a fault too: it is most often a
 * misspelled one, so the message lists the names that exist.
 */
export const partProblems = (
    part: SourceKind | Contribution
): ReadonlyArray<string> => {
    const tagged = Predicate.hasProperty(part, "_tag");

    if (!tagged) {
        const fault = sourceFault(part);

        return fault === undefined
            ? []
            : [`a Source kind cannot be used: ${fault}`];
    }

    // The functions of bound parts run in the host's own fiber: only parts that haumea bound itself are taken.
    if (!isBound(part))
        return [
            "its parts were not made with `haumea.plugin({ ... })`. Give the parts to it: an object that only has their form is not loaded.",
        ];

    // The host of a plugin's parts is not a part an author writes: `haumea.plugin` set it.
    const { host, ...written } = part;

    const checked = Schema.decodeUnknownResult(
        Parts,
        STRICT
    )(isPluginHost(host) ? written : part);

    if (checked._tag === "Failure") {
        // A broken tool is told by its own sentence, which says more than "tools[0].description is missing".
        const given = Array.isArray(part.tools) ? part.tools : [];

        const own = toolFaults(
            given.map((tool) => ({
                name:
                    Predicate.hasProperty(tool, "name") &&
                    Predicate.isString(tool.name)
                        ? tool.name
                        : "?",
            })),
            given
        );

        return [
            ...schemaFaults(checked.failure, part).map(
                (fault) => `${PARTS}${fault}`
            ),
            ...own.map(placed),
        ];
    }

    const sources = (checked.success.sources ?? []).flatMap((kind, index) => {
        const found = Predicate.isObjectOrArray(kind)
            ? sourceFault(kind)
            : "it is not a Source kind.";

        return found === undefined
            ? []
            : [`${PARTS}in \`sources[${index}]\`, ${found}`];
    });

    return [
        ...toolFaults(checked.success.tools ?? [], part.tools ?? []).map(
            placed
        ),
        ...sources,
    ];
};

/** The first fault of one answered part, or nothing. */
export const partProblem = (
    part: SourceKind | Contribution
): string | undefined => partProblems(part)[0];
