// Settings in the operator's dashboard: what haumea is configured to do, as it runs now. The Policy (who may start
// work, the rules, the tool tiers), the Sources, the models and limits, the tools with the tier each one gets, and the
// prompts. Read only: the config file is the one place a setting is changed. No secret is in any answer.
import { readFileSync } from "node:fs";
import { Effect, Layer } from "effect";
import { agentsOf, assessmentOf, HaumeaConfig } from "../app/config.ts";
import { configPath, DEFAULT_STATE } from "../app/home.ts";
import { policyVersion } from "../core/policy/config.ts";
import { PolicySource } from "../core/ports.ts";
import { StoredScripts } from "../executor/stored-scripts.ts";
import { Sources } from "../sources/registry.ts";
import { Toolbox } from "../tools/mcp.ts";
import { routesOn } from "./route.ts";
import { tiersOf } from "./tool-tiers.ts";

export { tiersOf } from "./tool-tiers.ts";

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
            const scripts = (yield* StoredScripts).all;
            const route = routesOn(port);
            const agents = agentsOf(config);
            const assessment = assessmentOf(config);

            const settings = Effect.gen(function* () {
                const policy = yield* policies.current;
                // Read at each request: a tool server that connects late adds its tools then.
                const { tools } = toolbox;

                return {
                    file: configPath(process.env, process.cwd()),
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
                        tools: tools.filter((tool) =>
                            tool.name.startsWith(`${server.name}_`)
                        ).length,
                    })),
                    tools: tools.map((tool) => ({
                        name: tool.name,
                        description: tool.description.slice(0, 300),
                        readOnly: tool.readOnlyHint,
                        tiers: tiersOf(policy, tool),
                    })),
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
                            text: textOf(agents.prompt),
                        },
                        {
                            name:
                                assessment.implementation === "model"
                                    ? "Assessor"
                                    : "Orchestrator",
                            file: assessment.prompt,
                            text: textOf(assessment.prompt),
                        },
                    ],
                };
            });

            return route("GET", "/api/settings", () => settings);
        })
    );
