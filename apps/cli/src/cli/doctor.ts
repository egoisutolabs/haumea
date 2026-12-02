// `haumea doctor`: check the setup before the start, and say what a person must still do. It reads the config,
// loads the plugins and the Sources, connects to each tool server (offline: only to those that are commands),
// compares the tools with the Policy, and asks whether `haumea serve` would start now (`doctor/serving.ts`). It
// says "Ready" only when it would.
import { NodeServices } from "@effect/platform-node";
import {
    assessmentOf,
    modelUrlProblem,
    readConfig,
} from "@haumea/core/app/config.ts";
import { stateFile } from "@haumea/core/app/home.ts";
import { envReferences } from "@haumea/core/app/config/env.ts";
import type { HaumeaConfigValue } from "@haumea/core/app/config/schema.ts";
import { sourceSettingsProblem } from "@haumea/core/app/config/settings.ts";
import { answeringRedactor } from "@haumea/core/app/model-redactor.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { outreachToolName } from "@haumea/core/core/models/destination.ts";
import type { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { globMatches, unruledTools } from "@haumea/core/core/policy/tools.ts";
import {
    modelEndpoints,
    modelEndpointLines,
} from "@haumea/core/llm/endpoints.ts";
import { type LoadedPlugin, partsLine } from "@haumea/core/plugins/loaded.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import {
    toolServerRedactor,
    handedBy,
} from "@haumea/core/plugins/redact/handed.ts";
import { checkPluginTrust } from "@haumea/core/plugins/trust/runtime.ts";
import { KINDS } from "@haumea/core/sources/catalog.ts";
import { routePath, type LoadedSource } from "@haumea/core/sources/kind.ts";
import { loadInstances } from "@haumea/core/sources/registry.ts";
import { isCustomModel } from "@haumea/core/plugins/models.ts";
import { Toolbox, toolServerBoardName } from "@haumea/core/tools/mcp.ts";
import { Effect, Layer, Logger } from "effect";
import { FetchHttpClient } from "effect/http";
import { BUNDLED } from "../bundled.ts";
import { ROLES } from "../model-check.ts";
import { dashboardFiles } from "../package.ts";
import { paths, Problem, type Context } from "./context.ts";
import { offlineEnv } from "../dev/offline.ts";
import { RESERVED } from "./host-commands.ts";
import { knownOf } from "./source/kinds.ts";
import {
    checkListening,
    checkModelEndpoints,
    checkOutbox,
    checkPorts,
    checkState,
} from "./doctor/serving.ts";
import { editedText, policyOf } from "./policy.ts";
import { readSetup } from "./setup-file.ts";

/** The three kinds of diagnostic lines in the doctor report. */
export interface Checks {
    /** Something that was checked and is right: a tick. */
    readonly good: (text: string) => void;
    readonly bad: (text: string) => void;
    readonly note: (text: string) => void;
    /** A fact that was read and not checked: a neutral mark, never a tick. Without it the fact is a note. */
    readonly fact?: (text: string) => void;
    /**
     * Something that does not stop the start and keeps haumea from work, such as a model that does not answer.
     * Without it such a thing is a problem.
     */
    readonly unready?: (text: string) => void;
}

/** What the line of a model that does not work ends with: what is true of the start. */
export const STARTS_WITHOUT_WORK =
    "`haumea serve` starts, and takes no work until the model answers.";

/** What a role's line ends with when no request went to its model. */
export const NOT_ASKED = "not asked (offline)";

/** Report each loaded Source and its admission settings. */
const checkSources = (
    sources: ReadonlyArray<LoadedSource>,
    policy: PolicyConfig,
    { good, note }: Checks
): void => {
    for (const source of sources) {
        const part = policy.sources[source.id];

        // The route as the loaded instance has it: a kind, or its settings, can name another than the default.
        const route =
            source.routes === undefined
                ? ""
                : `, route ${routePath(source.route ?? `/sources/${source.id}`)}`;

        good(`Source ${source.id} (${source.kind})${route}`);

        if (part === undefined)
            note(
                `the Policy has no part for ${source.id}: nothing from it is accepted`
            );
        else if (
            part.allowed.length === 0 &&
            Object.keys(part.admission).length === 0
        )
            note(
                `nobody may ask for work on ${source.id}: haumea policy allow ${source.id} <their id>`
            );
    }
};

/** Report the dashboard's configured address or why it is unavailable. */
const checkDashboard = (
    config: HaumeaConfigValue,
    { good, note }: Checks
): void => {
    const adminPort = config.http?.adminPort ?? 3979;

    if (adminPort === 0) note("the dashboard is off (http.adminPort is 0)");
    else if (dashboardFiles() === undefined)
        note("the dashboard's page is not built (pnpm build)");
    else good(`dashboard on http://127.0.0.1:${adminPort}`);
};

/**
 * Report the model of each role with its whole address, or a missing plugin model, without exposing credentials.
 * The lines are facts of the config, not checks: no tick. `asked` says whether a request goes to the models in
 * this run (`checkModelEndpoints` reports its answer); without it each line says that nothing was asked.
 */
export const checkModels = (
    config: HaumeaConfigValue,
    plugins: ReadonlyArray<LoadedPlugin>,
    { bad, note, fact = note }: Checks,
    asked = false
): void => {
    try {
        const endpoints = modelEndpoints(
            { ...config.models, assessor: assessmentOf(config).model },
            plugins
        );

        const answering = answeringRedactor(config, plugins);
        const lines = modelEndpointLines(endpoints, answering);

        ROLES.forEach((role, index) => {
            const model = endpoints[role];

            // A plugin's own model has no address: its name says which one it is.
            const line = isCustomModel(model)
                ? `model ${role}: the plugin's model ${answering(model)(model.name)} (plugin:${answering(model)(model.name)})`
                : (lines[index] ?? "");

            fact(asked ? line : `${line}, ${NOT_ASKED}`);
        });
    } catch (error) {
        bad(
            error instanceof Error
                ? error.message
                : "The model endpoints could not be resolved."
        );
    }
};

/** How many tool names one line shows. */
const SHOWN = 12;

const some = (names: ReadonlyArray<string>) =>
    names.length <= SHOWN
        ? names.join(", ")
        : `${names.slice(0, SHOWN).join(", ")} and ${names.length - SHOWN} more`;

/** The tools of each server, and the servers that did not connect with the cause. */
const connected = (
    servers: Parameters<typeof Toolbox.layer>[0],
    redactOf: Parameters<typeof Toolbox.layer>[2]
) =>
    Effect.gen(function* () {
        const { tools } = yield* Toolbox;
        const board = yield* (yield* HealthBoard).all;

        return servers.map((server) => {
            const health = board[toolServerBoardName(server.name)];

            const own = tools.filter((tool) =>
                tool.name.startsWith(`${server.name}_`)
            );

            return {
                name: server.name,
                tools: own.map((tool) => tool.name),
                problem:
                    health === undefined || health.state === "ok"
                        ? undefined
                        : health.detail,
            };
        });
    }).pipe(
        Effect.provide(
            Toolbox.layer(servers, [], redactOf).pipe(
                Layer.provideMerge(HealthBoard.layer),
                Layer.provide(
                    Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer)
                )
            )
        ),
        Effect.scoped
    );

/**
 * Connect to each server and report missing or unused tool rules. Offline, a server at a URL is not asked: a
 * call of a URL is the network. A server that is a command is still started: a child process of this computer is
 * not the network.
 */
const checkTools = (
    config: HaumeaConfigValue,
    policy: PolicyConfig,
    extra: ReadonlyArray<string>,
    offline: boolean,
    { good, bad, note, fact = note }: Checks
) =>
    Effect.gen(function* () {
        const all = config.mcp ?? [];

        // Each server that is asked, with its place in the config's list: its redactor goes by that place.
        const asked = all.flatMap((server, place) =>
            offline && "url" in server ? [] : [{ server, place }]
        );

        // What a server says of a failed connection is redacted for the secrets the config gave to that server.
        const servers = yield* connected(
            asked.map(({ server }) => server),
            (index) =>
                toolServerRedactor(
                    envReferences(config),
                    asked[index]?.place ?? index
                )
        );

        const names = servers.flatMap((server) => server.tools);

        for (const server of all) {
            const found = servers.find((each) => each.name === server.name);

            if (found === undefined)
                fact(`tool server ${server.name}: ${NOT_ASKED}`);
            else if (found.problem === undefined)
                good(`tool server ${found.name}: ${found.tools.length} tools`);
            else bad(`tool server ${found.name}: ${found.problem}`);
        }

        const callable = [...extra, ...names];

        const unruled = unruledTools(policy, callable);

        if (unruled.length > 0)
            note(
                `no tool rule names ${unruled.length} of ${callable.length} tools, so haumea cannot call them: ${some(unruled)}. \`haumea tools\` shows each with its arguments; \`haumea policy tool <pattern> <tier>\` lets haumea call some.`
            );

        const idle = policy.tools.flatMap((rule) =>
            callable.some((tool) => globMatches(rule.tool, tool))
                ? []
                : [rule.tool]
        );

        // A rule may be for a tool of a server that gave no list: only a full list shows a rule that names nothing.
        if (
            idle.length > 0 &&
            asked.length === all.length &&
            servers.every((server) => server.problem === undefined)
        )
            note(
                `tool rules that match no tool: ${some(idle)}. Remove one with \`haumea policy tool '${idle[0] ?? ""}' --remove\`.`
            );
    });

/** The endpoints of the two roles, or nothing when a role names a model no plugin gives (`checkModels` says so). */
const endpointsOf = (
    config: HaumeaConfigValue,
    plugins: ReadonlyArray<LoadedPlugin>
) => {
    try {
        return modelEndpoints(
            { ...config.models, assessor: assessmentOf(config).model },
            plugins
        );
    } catch {
        return undefined;
    }
};

/** Check what `haumea serve` needs at its start. Answers the process of a haumea that serves this home now. */
const checkServing = (
    config: HaumeaConfigValue,
    plugins: ReadonlyArray<LoadedPlugin>,
    file: string,
    offline: boolean,
    checks: Checks
) =>
    Effect.promise(async () => {
        const serving = checkState(stateFile(file, config.state?.path), checks);

        if (offline) {
            checks.note(
                "not checked (--offline): whether the model endpoint answers, whether a tool server at a URL answers, and whether the two ports are free"
            );

            return serving;
        }

        // The ports of a home that is served are held by its own haumea.
        if (serving === undefined) await checkPorts(config, file, checks);

        const endpoints = endpointsOf(config, plugins);

        if (endpoints !== undefined)
            await checkModelEndpoints(
                endpoints,
                answeringRedactor(config, plugins),
                checks
            );

        return serving;
    });

/**
 * The lines of the report, how many of them a person must repair before the start, and the process of a haumea
 * that serves this home now. Only with `network` it asks the model endpoint and looks at the two ports.
 */
export const examine = (context: Context, network = false) =>
    Effect.gen(function* () {
        const lines: Array<string> = [];
        let problems = 0;

        const bad = (text: string) => {
            problems++;
            lines.push(`  ✗ ${text}`);
        };

        let unready = 0;

        // `✗` is for what stops the start. A model that does not answer does not: haumea starts, and waits.
        const notReady = (text: string) => {
            unready++;
            lines.push(`  ! ${text} ${STARTS_WITHOUT_WORK}`);
        };

        const good = (text: string) => lines.push(`  ✓ ${text}`);
        const note = (text: string) => lines.push(`  ! ${text}`);
        const fact = (text: string) => lines.push(`  · ${text}`);
        const { config: file } = paths(context);

        // Without the network nothing asks the model, so its endpoint and key need no value yet: a new setup is
        // checked as `haumea ask --offline` reads it, and the secrets it still lacks are a note.
        const env = network
            ? context.env
            : offlineEnv(context.env, context.cwd);

        const unset = Object.keys(env).filter(
            (name) => !Object.hasOwn(context.env, name)
        );

        // The setup's plugins are listed first: a mistake in the settings of a Source or of a plugin is then in
        // the one list of the config's mistakes.
        const known = yield* Effect.promise(() => knownOf(context));

        const config = yield* readConfig(
            env,
            context.cwd,
            [],
            known.kinds,
            known.plugins
        );

        // An address that is none fails every later use with the words of the URL parser.
        const address = modelUrlProblem(file, readSetup(file), config);

        if (address !== undefined)
            return yield* Effect.fail(new Problem(address));

        good(`config ${file}`);

        if (unset.length > 0)
            note(
                `the model's ${unset.length === 1 ? "secret" : "secrets"} ${unset.join(" and ")} ${unset.length === 1 ? "is" : "are"} not set: \`haumea serve\` needs ${unset.length === 1 ? "it" : "them"} (haumea secret set ${unset[0] ?? ""}); \`haumea ask --offline\` does not`
            );

        const warnings = yield* Effect.try({
            try: () => checkPluginTrust(config.plugins ?? []),
            catch: (error) => new Problem(String(error)),
        });

        for (const warning of warnings) note(warning);

        const plugins = yield* loadPlugins({
            files: config.plugins ?? [],
            bundled: BUNDLED,
            reserved: RESERVED,
            settings: config.pluginSettings ?? {},
            sources: config.sources,
            handed: handedBy(envReferences(config), config.sources),
        });

        for (const plugin of plugins) good(`plugin ${partsLine(plugin)}`);

        // Settings for a plugin that is not there do nothing: most often the name is misspelt.
        const named = new Set([
            ...plugins.map((plugin) => plugin.name),
            ...(config.disabledPlugins ?? []),
        ]);

        for (const name of Object.keys(config.pluginSettings ?? {}))
            if (!named.has(name))
                note(
                    `\`pluginSettings.${name}\` is for a plugin ${name}, and no such plugin is loaded: the settings do nothing. The plugins: ${plugins.map((plugin) => plugin.name).join(", ")}. \`haumea plugin list\` shows each.`
                );

        good(
            `${plugins.reduce((count, plugin) => count + (plugin.skills?.length ?? 0), 0)} skills`
        );

        const kinds = [
            ...KINDS,
            ...plugins.flatMap((plugin) => plugin.sources),
        ];

        // The settings of each Source, in the words of every other config mistake.
        const mistaken = sourceSettingsProblem(file, kinds);

        if (mistaken !== undefined)
            return yield* Effect.fail(new Problem(mistaken));

        const sources = yield* loadInstances(config.sources, kinds);

        const { policy, where, revision, edited } = yield* policyOf(context);

        good(
            `Policy ${revision === undefined ? "of the config file" : `revision ${revision} in ${where}`}, mode ${policy.mode}`
        );

        if (revision !== undefined && edited) note(editedText(file, revision));

        const checks = { good, bad, note, fact, unready: notReady };

        if (unset.length === 0) checkModels(config, plugins, checks, network);
        checkSources(sources, policy, checks);

        const extra = [
            ...plugins.flatMap((plugin) =>
                plugin.tools.map((tool) => tool.name)
            ),
            ...(config.destinations ?? []).map((entry) =>
                outreachToolName(entry.id)
            ),
        ];

        yield* checkTools(config, policy, extra, !network, checks);
        checkListening(config, checks);
        checkDashboard(config, checks);

        const serving = yield* checkServing(
            config,
            plugins,
            file,
            !network,
            checks
        );

        const undelivered = yield* checkOutbox(
            stateFile(file, config.state?.path),
            checks
        );

        return { lines, problems, unready, serving, unset, undelivered };
    }).pipe(
        // The report is the output: the log lines of the parts stay out of it.
        Effect.provide(Logger.layer([]))
    );

/**
 * Print the setup checks and refuse to start with reported problems. `--offline` calls no URL: not the model
 * endpoint, and not a tool server at a URL. It still starts the tool servers that are commands.
 */
export const doctor = async (
    context: Context,
    words: ReadonlyArray<string> = []
): Promise<void> => {
    const offline = words.includes("--offline");

    const found = await Effect.runPromise(
        examine(context, !offline).pipe(
            Effect.catch((error) =>
                Effect.succeed({
                    lines: [`  ✗ ${error.message}`],
                    problems: 1,
                    unready: 0,
                    serving: undefined,
                    unset: [],
                    undelivered: 0,
                })
            )
        )
    );

    context.say(found.lines.join("\n"));

    if (found.problems > 0)
        throw new Problem(
            `${found.problems} problem${found.problems === 1 ? "" : "s"} to repair before \`haumea serve\`.`
        );

    if (found.unready > 0)
        throw new Problem(
            `\`haumea serve\` starts on this setup, and takes no work until ${found.unready === 1 ? "the model line above is" : "the model lines above are"} repaired.`
        );

    // A message that did not go out stops no start, and is still not "nothing": the line above says where to act.
    const owed =
        found.undelivered === 0
            ? ""
            : ` ${found.undelivered} message${found.undelivered === 1 ? "" : "s"} did not go out: see the line marked ! above.`;

    if (found.serving !== undefined)
        return context.say(
            `${owed === "" ? "Nothing to repair." : "Nothing stops haumea."} A haumea serves this home already (process ${found.serving}).${owed}`
        );

    if (found.unset.length > 0)
        return context.say(
            `Ready for \`haumea ask --offline\`. Before \`haumea serve\`, set the model's ${found.unset.length === 1 ? "secret" : "secrets"}: ${found.unset.map((name) => `haumea secret set ${name}`).join(", ")}`
        );

    context.say(
        `${
            offline
                ? "Ready as far as checked without the network: haumea serve"
                : "Ready: haumea serve"
        }${owed === "" ? "" : `.${owed}`}`
    );
};
