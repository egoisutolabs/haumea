// `haumea source`: add, list and remove the Sources of a setup. It discovers the kinds and their starting settings,
// publishes the config and the Policy in a safe order, and rolls the config back when the Policy save fails.
import { existsSync, readFileSync } from "node:fs";
import {
    configMistakes,
    HaumeaConfigSchema,
    mistakesText,
    policyProblem,
} from "@haumea/core/app/config.ts";
import { SourcePolicy, PolicyConfig } from "@haumea/core/core/policy/config.ts";
import {
    routePath,
    type SourceKind,
    type SourceSetup,
} from "@haumea/core/sources/kind.ts";
import { Effect, Predicate, Schema } from "effect";
import { paths, Problem, setupOf, type Context } from "./context.ts";
import { policyOf, savePolicyRevision } from "./policy.ts";
import {
    Fields,
    fieldsAt,
    fitting,
    setupFrom,
    writeSetup,
    referenced,
} from "./setup-file.ts";
import {
    checkSourceSettings,
    kindsOf,
    secretPrefix,
    unbuiltPlugins,
} from "./source/kinds.ts";
import { setSourceSettings } from "./config-set.ts";
import { usageProblem } from "./usage.ts";

const Start = Schema.Struct({
    settings: Fields,
    policy: SourcePolicy,
    people: Schema.Boolean,
    machines: Schema.optional(Schema.Boolean),
    next: Schema.String,
    example: Schema.optional(
        Schema.declare(
            (
                value
            ): value is (
                url: string,
                secret: string
            ) => ReadonlyArray<string> => Predicate.isFunction(value),
            { expected: "a function" }
        )
    ),
});

const Http = Schema.Struct({ port: Schema.optionalKey(Schema.Number) });

/** Where this computer serves a route: the port of the Sources, 3978 when the config names none. */
const localUrl = (context: Context, route: string): string => {
    const http = Schema.decodeUnknownOption(Http)(
        fieldsAt(setupOf(context), "http")
    );

    const port = http._tag === "Some" ? (http.value.port ?? 3978) : 3978;

    return `http://127.0.0.1:${port}${route}`;
};

/** What to say of a Source that is not there: its id, and the Sources that are. */
const noSource = (id: string, ids: ReadonlyArray<string>): string =>
    `No Source ${id}. ${ids.length === 0 ? "The config has no Source." : `The Sources: ${ids.join(", ")}.`}`;

/** Find a kind and explain an unknown name. */
const kindOf = (kinds: ReadonlyArray<SourceKind>, kind: string): SourceKind => {
    const found = kinds.find((entry) => entry.kind === kind);

    if (found === undefined)
        throw new Problem(
            `Unknown Source kind "${kind}". Known kinds: ${kinds.map((entry) => entry.kind).join(", ")}.`
        );

    return found;
};

/** Read the actual route of an instance without starting its intake. */
export const routeOf = async (
    kind: SourceKind,
    id: string,
    settings: Fields
): Promise<string | undefined> => {
    const loaded = await Effect.runPromise(kind.load(id, settings));

    return loaded.routes === undefined
        ? undefined
        : routePath(loaded.route ?? `/sources/${id}`);
};

/**
 * What a kind's `setup` answered, checked. A wrong answer is a fault of the kind's plugin: the message names the
 * kind and the fields of a setup, and does not call them keys of the config.
 */
const decodeStart = (kind: string, answer: SourceSetup): typeof Start.Type => {
    try {
        return Schema.decodeUnknownSync(Start, {
            onExcessProperty: "error",
            errors: "all",
        })(answer);
    } catch (error) {
        if (!Schema.isSchemaError(error)) throw error;

        throw new Problem(
            `${mistakesText(
                `The \`setup\` of the Source kind "${kind}"`,
                configMistakes(error.issue, undefined, [], {
                    name: "a kind's setup",
                    part: "field",
                })
            )}\nThis is a fault of the plugin that gives the kind, not of your config.`,
            { cause: error }
        );
    }
};

/** Validate a kind's starting settings and read its route before publishing the config. */
const startOf = async (context: Context, kind: string, id: string) => {
    const kinds = await kindsOf(context);

    // A kind that a plugin makes with its settings is not known while those settings do not resolve.
    if (!kinds.some((entry) => entry.kind === kind)) {
        const unbuilt = await unbuiltPlugins(context);

        if (unbuilt.length > 0)
            throw new Problem(
                `Unknown Source kind "${kind}". Known kinds: ${kinds.map((entry) => entry.kind).join(", ")}. The kinds of ${unbuilt.length === 1 ? "the plugin" : "the plugins"} ${unbuilt.join(", ")} are not known: ${unbuilt.length === 1 ? "it has" : "they have"} settings that are not complete yet. See what is missing: haumea plugin settings ${unbuilt[0] ?? ""}`
            );
    }

    const found = kindOf(kinds, kind);
    const prefix = secretPrefix(id);

    const setup = decodeStart(
        kind,
        found.setup?.(prefix) ?? {
            settings: {},
            policy: {
                allowed: [],
                bots: [],
                admission: { events: { unlistedUnaddressed: "inferred" } },
            },
            people: true,
            next: `"${kind}" is a plugin's kind: put its settings in the config, then run \`haumea doctor\`. `,
        }
    );

    const route =
        found.setup === undefined
            ? undefined
            : await routeOf(found, id, setup.settings);

    return { ...setup, route };
};

const unchanged = (file: string, expected: string): boolean =>
    existsSync(file) && readFileSync(file, "utf8") === expected;

/** Validate and publish a Source edit, revoking admission first on removal. */
export const saveSource = async (
    context: Context,
    id: string,
    entry?: Fields,
    part?: SourcePolicy,
    persistPolicy = savePolicyRevision
): Promise<string> => {
    const { config } = paths(context);
    const before = readFileSync(config, "utf8");

    const setup = setupFrom(before, config);

    const { [id]: previous, ...kept } = fieldsAt(setup, "sources");

    if (entry !== undefined && previous !== undefined)
        throw new Problem(
            `There is a Source ${id} already. Give the new one another id (haumea source add <kind> <id>), or remove that one first: haumea source remove ${id}. \`haumea source list\` shows the Sources.`
        );

    if (entry === undefined && previous === undefined)
        throw new Problem(noSource(id, Object.keys(kept)));
    const sources = entry === undefined ? kept : { ...kept, [id]: entry };
    const found = await Effect.runPromise(policyOf(context));

    const change = (policy: PolicyConfig): PolicyConfig => {
        const { [id]: _previous, ...remaining } = policy.sources;

        return {
            ...policy,
            sources:
                part === undefined ? remaining : { ...remaining, [id]: part },
        };
    };

    const filed = change(
        fitting(
            config,
            setup,
            () => Schema.decodeUnknownSync(PolicyConfig)(setup["policy"]),
            ["policy"]
        )
    );

    const next = {
        ...setup,
        sources,
        policy: Schema.decodeUnknownSync(Fields)(filed),
    };

    const checked = fitting(config, next, () =>
        Schema.decodeUnknownSync(HaumeaConfigSchema, {
            onExcessProperty: "error",
            errors: "all",
        })(next)
    );

    const policy = Schema.decodeUnknownSync(PolicyConfig)(change(found.policy));

    const problem =
        policyProblem(checked, filed) ?? policyProblem(checked, policy);

    if (problem !== undefined) throw new Problem(problem);

    const publish = () => {
        if (!unchanged(config, before))
            throw new Problem(
                `The config ${config} changed during the Source edit. Kept the newer file; retry the command.`
            );
        writeSetup(config, next);
    };

    const revision = found.revision;

    const what =
        part === undefined
            ? `its part for the Source ${id} is removed.`
            : `it has a part for the Source ${id} now.`;

    if (revision === undefined) {
        publish();

        return `Changed the Policy in ${config}: ${what}`;
    }

    const persist = () =>
        Effect.runPromise(persistPolicy(found.where, revision, policy, what));

    if (entry === undefined) {
        const saved = await persist();
        publish();

        return saved;
    }

    publish();
    const published = `${JSON.stringify(next, null, 4)}\n`;

    try {
        return await persist();
    } catch (error) {
        if (!unchanged(config, published))
            throw new Problem(
                `The Policy save failed and the config ${config} changed. Rollback conflict: kept the newer file. Review its Source and Policy settings before retrying.`,
                { cause: error }
            );
        writeSetup(config, setup);
        throw error;
    }
};

const ID = /^[a-z][a-z0-9-]{0,31}$/;

const add = async (context: Context, kind = "", id = kind) => {
    const sources = fieldsAt(setupOf(context), "sources");

    if (kind === "")
        throw usageProblem(
            ["source", "add"],
            `Say which kind of Source. Known kinds: ${(await kindsOf(context)).map((entry) => entry.kind).join(", ")}.`
        );

    if (!ID.test(id))
        throw usageProblem(
            ["source", "add"],
            `"${id}" cannot be the id of a Source.`
        );

    if (id === "schedule")
        throw new Problem(
            'The Source id "schedule" is haumea\'s own, for schedules; use another id'
        );

    if (sources[id] !== undefined)
        throw new Problem(
            `There is a Source ${id} already. Give the new one another id (haumea source add <kind> <id>), or remove that one first: haumea source remove ${id}. \`haumea source list\` shows the Sources.`
        );

    const made = await startOf(context, kind, id);
    const entry: Fields = { kind, settings: made.settings };
    const saved = await saveSource(context, id, entry, made.policy);

    const route =
        made.route === undefined
            ? "no HTTP route"
            : `https://<your host>${made.route}`;

    context.say(
        [
            `Added the ${kind} Source ${id}. ${saved} A haumea that runs serves it after its next start.`,
            ...referenced(made.settings).map(
                (name) => `  haumea secret set ${name}`
            ),
            made.next.replaceAll("<route>", route),
            // One request to copy, when the kind gives one for a new instance.
            ...(made.route === undefined || made.example === undefined
                ? []
                : made.example(
                      localUrl(context, made.route),
                      referenced(made.settings)[0] ?? ""
                  )),
            made.people
                ? `Nobody may ask for work on it yet: haumea policy allow ${id} <their id> [name]`
                : "",
        ]
            .filter((text) => text !== "")
            .join("\n")
    );
};

const remove = async (context: Context, id = "") => {
    const gone = fieldsAt(setupOf(context), "sources")[id];

    if (id === "")
        throw usageProblem(["source", "remove"], "Say which Source.");

    if (gone === undefined)
        throw new Problem(
            noSource(id, Object.keys(fieldsAt(setupOf(context), "sources")))
        );
    const saved = await saveSource(context, id);
    const secrets = referenced(gone);

    context.say(
        [
            `Removed the Source ${id}. ${saved}`,
            ...(secrets.length === 0
                ? []
                : [
                      `Its secret${secrets.length === 1 ? "" : "s"} ${secrets.join(", ")} stay${secrets.length === 1 ? "s" : ""} in the secrets file. Remove ${secrets.length === 1 ? "it" : "each"} when nothing else uses it: haumea secret remove ${secrets[0] ?? ""}`,
                  ]),
            "A haumea that runs serves the Source until its next start.",
        ].join("\n")
    );
};

/** Run a Source setup command. */
export const source = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const [verb, first, second] = words;

    if (verb === "add") return add(context, first, second);

    if (verb === "remove") return remove(context, first);

    if (verb === "set")
        return setSourceSettings(context, first, words.slice(2));

    if (verb === "list") {
        await checkSourceSettings(context);

        const kinds = await kindsOf(context);

        const lines = await Promise.all(
            Object.entries(fieldsAt(setupOf(context), "sources")).map(
                async ([id, entry]) => {
                    const fields = fieldsAt({ entry }, "entry");
                    const kind = String(fields["kind"]);

                    const route =
                        kind === "console"
                            ? "the dashboard"
                            : ((await routeOf(
                                  kindOf(kinds, kind),
                                  id,
                                  fieldsAt(fields, "settings")
                              )) ?? "no HTTP route");

                    return `${id.padEnd(16)} ${kind.padEnd(10)} ${route}`;
                }
            )
        );

        return context.say(lines.join("\n"));
    }

    throw usageProblem(["source", ...words]);
};
