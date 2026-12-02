// Settings in the operator's dashboard: what haumea is configured to do, as it runs now. The Policy (who may start
// work, the rules, the tool tiers), the Sources, the models and limits, the tools with the tier each one gets, and the
// prompts. Read only: the config file is the one place a setting is changed. No secret is in any answer.
import { Effect, Layer, Predicate, type Schema } from "effect";
import { readFileSync } from "node:fs";
import type { AgentTool } from "../agent/tool.ts";
import { agentsOf, assessmentOf, HaumeaConfig } from "../app/config.ts";
import {
    envReferences,
    referencesUnder,
    type PlacedReference,
} from "../app/config/env.ts";
import { configPath, DEFAULT_STATE } from "../app/home.ts";
import { type PolicyConfig, policyVersion } from "../core/policy/config.ts";
import { globMatches } from "../core/policy/tools.ts";
import { HealthBoard } from "../core/health.ts";
import { PolicySource, Store } from "../core/ports.ts";
import { Receipts } from "../core/receipts.ts";
import { StoredScripts } from "../executor/stored-scripts.ts";
import { Plugins } from "../plugins/load.ts";
import { routePath } from "../sources/kind.ts";
import { Sources } from "../sources/registry.ts";
import { Toolbox, toolServerBoardName } from "../tools/mcp.ts";
import { routesOn } from "./route.ts";
import { homeShort } from "./short-path.ts";
import { originOf, toolFacts } from "./tools.ts";

// The tiers a tool can get under a Policy, as Settings shows them next to each tool.

/**
 * The tiers a tool can get, in the order the Policy tries its rules: each rule whose name pattern matches, up to the
 * first one without argument patterns (it matches every call). With no such rule, a call that none matches does not
 * run: the last entry is `deny` with no rule.
 */
export const tiersOf = (policy: PolicyConfig, tool: AgentTool) => {
    const matching = policy.tools.filter((rule) =>
        globMatches(rule.tool, tool.name)
    );

    const end = matching.findIndex((rule) => rule.args === undefined);
    const tried = end === -1 ? matching : matching.slice(0, end + 1);

    const tiers = tried.map((rule) => ({
        tier: rule.tier,
        rule: rule.tool,
        when: rule.args,
    }));

    return end === -1
        ? [
              ...tiers,
              {
                  tier: "deny" as const,
                  rule: undefined,
                  when: undefined,
              },
          ]
        : tiers;
};

// The settings of one part of the config, as the file has them: a secret is its `env:NAME`, never its value.

/** One setting of a Source or of a plugin, as a person reads it. */
export interface SettingView {
    readonly name: string;
    /** The value as the config has it: `env:NAME` for a reference, the value itself for a number or a switch. */
    readonly value: string;
    /** The environment variable the config names for it. Its value is set: haumea does not start without it. */
    readonly env?: string;
}

/** A name that says its value is a secret. Such a value is not shown when the file has it as plain text. */
const SECRET_NAME = /secret|token|password|passwd|key|auth|credential/i;

/** The most characters of one written value an answer holds. */
const VALUE_CHARS = 200;

/**
 * The settings under one place of the config (`["sources", "ci", "settings"]`). A value that came from the
 * environment is named by its variable. A text that the file has itself is shown, unless its name says it is a
 * secret: then the answer says only that the file has it.
 */
export const settingsView = (
    settings: Readonly<Record<string, Schema.Json>> | undefined,
    references: ReadonlyArray<PlacedReference>,
    path: ReadonlyArray<string>
): ReadonlyArray<SettingView> =>
    Object.entries(settings ?? {}).map(([name, value]): SettingView => {
        const under = referencesUnder(references, [...path, name]);

        const own = under.find(
            (reference) => reference.path.length === path.length + 1
        );

        if (own !== undefined)
            return { name, value: `env:${own.name}`, env: own.name };

        // A list or an object with a secret inside: its variables are named, and nothing of it is shown.
        if (under.length > 0)
            return {
                name,
                value: under.map((each) => `env:${each.name}`).join(", "),
            };

        if (Predicate.isString(value) && SECRET_NAME.test(name))
            return { name, value: "(written in the config file, not shown)" };

        return {
            name,
            value: (Predicate.isString(value)
                ? value
                : JSON.stringify(value)
            ).slice(0, VALUE_CHARS),
        };
    });

/** The Source of a Thread key: `ci:build-13` came from the Source `ci`. */
const sourceOfThread = (key: string): string => key.split(":")[0] ?? "";

/** How many of the newest Decisions the read looks at for the last event of each Source. */
const DECISIONS_READ = 200;

// The Settings read and its route.

/** The host of a URL, for a person to recognize the endpoint. The path and any key in it stay out. */
const hostOf = (url: string): string => {
    try {
        return new URL(url).host;
    } catch {
        return "(not a URL)";
    }
};

const textOf = (path: string): string => {
    try {
        return readFileSync(path, "utf8");
    } catch {
        return `(cannot read ${path})`;
    }
};

/** The routes of Settings, for a dashboard that listens on `port`. */
export const settingsRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const config = yield* HaumeaConfig;
            const policies = yield* PolicySource;
            const sources = (yield* Sources).instances;
            const toolbox = yield* Toolbox;
            const plugins = yield* Plugins;
            const board = yield* HealthBoard;
            const store = yield* Store;
            const receipts = yield* Receipts;
            const references = envReferences(config);
            const sourcesPort = config.http?.port ?? 3978;

            // The plugin of each plugin tool. A tool of no plugin is a tool server's.
            const pluginOf = new Map(
                plugins.flatMap((plugin) =>
                    plugin.tools.map((tool) => [tool.name, plugin.name])
                )
            );

            const servers = (config.mcp ?? []).map((server) => server.name);

            // The path a Source receives on, with a secret of its plugin in it replaced. None: it has no route.
            const receivesAt = (source: (typeof sources)[number]) => {
                if (source.routes === undefined) return undefined;

                const path = routePath(source.route ?? `/sources/${source.id}`);

                return source.redact?.(path) ?? path;
            };

            // Where a value of the config comes from: the file has it, or it is haumea's default. A value the file
            // reads from the environment names its variable.
            const written = (path: ReadonlyArray<string>, has: boolean) => {
                const env = referencesUnder(references, path).find(
                    (reference) => reference.path.length === path.length
                )?.name;

                return env === undefined
                    ? { written: has }
                    : { written: has, env };
            };

            const scripts = (yield* StoredScripts).all;
            const route = routesOn(port);
            const agents = agentsOf(config);
            const assessment = assessmentOf(config);

            const settings = Effect.gen(function* () {
                const policy = yield* policies.current;
                // Read at each request: a tool server that connects late adds its tools then.
                const { tools } = toolbox;
                const health = yield* board.all;

                // The newest message haumea judged, by Source, and the newest message that did not go out.
                const lastEvent = new Map<string, string>();

                for (const decision of yield* store.recentDecisions(
                    DECISIONS_READ
                ))
                    lastEvent.set(
                        sourceOfThread(decision.threadKey),
                        decision.at
                    );

                const lastError = new Map<string, string>();

                for (const stuck of yield* receipts.stuck)
                    if (stuck.error !== "")
                        lastError.set(
                            stuck.message.channel.source,
                            stuck.error.slice(0, 300)
                        );

                return {
                    file: configPath(process.env, process.cwd()),
                    // The same file with the home directory as `~`: a long path does not break the page.
                    fileShort: homeShort(
                        configPath(process.env, process.cwd())
                    ),
                    policy: { ...policy, version: policyVersion(policy) },
                    sources: sources.map((source) => ({
                        id: source.id,
                        kind: source.kind,
                        enabled: source.enabled,
                        receives: source.routes !== undefined,
                        intake: source.run !== undefined,
                        answers: source.channel !== undefined,
                        notes: source.notes,
                        inPolicy: policy.sources[source.id] !== undefined,
                        // Where the Source receives, when it does: the path, and the address on this computer.
                        route: receivesAt(source),
                        url:
                            receivesAt(source) === undefined
                                ? undefined
                                : `http://127.0.0.1:${sourcesPort}${receivesAt(source)}`,
                        // How many people may ask on it, and how many machines may send to it, under the Policy.
                        people: policy.sources[source.id]?.allowed.length ?? 0,
                        machines: policy.sources[source.id]?.bots.length ?? 0,
                        lastEvent: lastEvent.get(source.id),
                        lastError: lastError.get(source.id),
                        settings: settingsView(
                            config.sources[source.id]?.settings,
                            references,
                            ["sources", source.id, "settings"]
                        ),
                    })),
                    models: {
                        endpoint: hostOf(config.models.url),
                        worker: config.models.worker,
                        assessor: assessment.model,
                    },
                    assessment: {
                        implementation: assessment.implementation,
                        timeoutSeconds: assessment.timeoutSeconds,
                        retries: assessment.retries,
                        maxTurns: assessment.maxTurns,
                        maxMessages: assessment.maxMessages,
                        keepMessages: assessment.keepMessages,
                    },
                    agents: {
                        maxWorkers: agents.maxWorkers,
                        maxTurns: agents.maxTurns,
                        maxResultChars: agents.maxResultChars,
                        compactAtTokens: agents.compactAtTokens,
                        keepTokens: agents.keepTokens,
                        code: agents.code,
                    },
                    runtime: {
                        port: config.http?.port ?? 3978,
                        adminPort: port,
                        state: config.state?.path ?? DEFAULT_STATE,
                    },
                    // A server's name and how haumea reaches it. Its command's environment and its headers hold secrets.
                    mcp: (config.mcp ?? []).map((server) => ({
                        name: server.name,
                        reach:
                            "url" in server
                                ? hostOf(server.url)
                                : server.command,
                        tools: tools.filter(
                            (tool) =>
                                originOf(tool.name, servers, pluginOf)?.name ===
                                    server.name && !pluginOf.has(tool.name)
                        ).length,
                        // Why its tools are not there, when it did not connect.
                        ...(() => {
                            const part =
                                health[toolServerBoardName(server.name)];

                            return part === undefined || part.state === "ok"
                                ? {}
                                : { problem: part.detail };
                        })(),
                    })),
                    tools: tools.map((tool) => {
                        const facts = toolFacts(tool, policy);

                        return {
                            name: tool.name,
                            description: tool.description.slice(0, 300),
                            readOnly: tool.readOnlyHint,
                            tiers: tiersOf(policy, tool),
                            // The same view as `haumea tools`: where it comes from, the rules that decide a
                            // call, its arguments as the model sees them, and one line to try it.
                            from: originOf(tool.name, servers, pluginOf),
                            text: facts.description.slice(0, 4000),
                            policy: facts.policy,
                            rules: facts.rules,
                            open: facts.open,
                            arguments: facts.arguments,
                            parameters: tool.parameters,
                            example: facts.example,
                        };
                    }),
                    // Where each value of Models and limits comes from, by its key in the config file. The two
                    // prompt files have no entry: the decoded config holds their path also when the file names none.
                    origins: {
                        "models.url": written(["models", "url"], true),
                        "models.worker": written(["models", "worker"], true),
                        "models.assessor": written(
                            ["models", "assessor"],
                            true
                        ),
                        "assessment.model": written(
                            ["assessment", "model"],
                            config.assessment?.model !== undefined
                        ),
                        ...Object.fromEntries(
                            (
                                [
                                    "implementation",
                                    "timeoutSeconds",
                                    "retries",
                                    "maxTurns",
                                    "maxMessages",
                                    "keepMessages",
                                ] as const
                            ).map((key) => [
                                `assessment.${key}`,
                                written(
                                    ["assessment", key],
                                    config.assessment?.[key] !== undefined
                                ),
                            ])
                        ),
                        ...Object.fromEntries(
                            (
                                [
                                    "maxWorkers",
                                    "maxTurns",
                                    "maxResultChars",
                                    "compactAtTokens",
                                    "keepTokens",
                                ] as const
                            ).map((key) => [
                                `agents.${key}`,
                                written(
                                    ["agents", key],
                                    config.agents?.[key] !== undefined
                                ),
                            ])
                        ),
                        "agents.code.timeoutSeconds": written(
                            ["agents", "code", "timeoutSeconds"],
                            config.agents?.code?.timeoutSeconds !== undefined
                        ),
                        "agents.code.maxCalls": written(
                            ["agents", "code", "maxCalls"],
                            config.agents?.code?.maxCalls !== undefined
                        ),
                        "http.port": written(
                            ["http", "port"],
                            config.http?.port !== undefined
                        ),
                        "http.adminPort": written(
                            ["http", "adminPort"],
                            config.http?.adminPort !== undefined
                        ),
                        "state.path": written(
                            ["state", "path"],
                            config.state?.path !== undefined
                        ),
                    },
                    services: config.services ?? [],
                    schedules: (config.schedules ?? []).map((schedule) => ({
                        id: schedule.id,
                        cron: schedule.cron,
                        tz: schedule.tz,
                        text: schedule.text,
                        rule: schedule.rule,
                    })),
                    scripts: scripts.map((script) => ({
                        name: script.name,
                        description: script.description,
                    })),
                    prompts: [
                        {
                            name: "Worker",
                            file: agents.prompt,
                            fileShort: homeShort(agents.prompt),
                            key: "agents.prompt",
                            text: textOf(agents.prompt),
                        },
                        {
                            name:
                                assessment.implementation === "model"
                                    ? "Assessor"
                                    : "Orchestrator",
                            file: assessment.prompt,
                            fileShort: homeShort(assessment.prompt),
                            key: "assessment.prompt",
                            text: textOf(assessment.prompt),
                        },
                    ],
                };
            });

            return route("GET", "/api/settings", () => settings);
        })
    );
