// `haumea tools`: every tool the agents could call, of the tool servers and of the plugins, each with its tier
// under the Policy in force, its description and its arguments. It is what a person reads before writing a tool
// rule, an `args` rule, or a `call` line for `haumea ask --offline`.
import { NodeServices } from "@effect/platform-node";
import type { AgentTool } from "@haumea/core/agent/tool.ts";
import { readConfig } from "@haumea/core/app/config.ts";
import { envReferences } from "@haumea/core/app/config/env.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { originOf, toolFacts } from "@haumea/core/admin/tools.ts";
import {
    argumentText,
    type Argument,
} from "@haumea/core/admin/tools/arguments.ts";
import type { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { globMatches } from "@haumea/core/core/policy/tools.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import {
    handedBy,
    toolServerRedactor,
} from "@haumea/core/plugins/redact/handed.ts";
import { Toolbox, toolServerBoardName } from "@haumea/core/tools/mcp.ts";
import { Effect, Layer, Logger, type Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { BUNDLED } from "../bundled.ts";
import { offlineEnv } from "../dev/offline.ts";
import { parse, Problem, type Context } from "./context.ts";
import { RESERVED } from "./host-commands.ts";
import { policyOf } from "./policy.ts";
import { meantText, usageProblem } from "./usage.ts";

/** One tool as `haumea tools` shows it. */
export interface ListedTool {
    readonly name: string;
    /** `tool server builds`, or `plugin pager`. */
    readonly from: string;
    /** The tier of the first rule that names the tool, or nothing when no rule does. */
    readonly tier?: string;
    /** How the Policy decides a call of it, in words: the tier, and the rules that look at arguments. */
    readonly policy: string;
    readonly description: string;
    readonly arguments: ReadonlyArray<Argument>;
    /** A line to type in `haumea ask --offline`. */
    readonly example: string;
}

const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";

const listed = (
    tool: AgentTool,
    from: string,
    policy: PolicyConfig
): ListedTool => {
    const facts = toolFacts(tool, policy);

    const tool_: ListedTool = {
        name: facts.name,
        from,
        policy: facts.policy,
        description: facts.description,
        arguments: facts.arguments,
        example: facts.example,
    };

    return facts.tier === undefined ? tool_ : { ...tool_, tier: facts.tier };
};

/**
 * The tools of this setup with the Policy in force, and each tool server that did not connect with the cause.
 * It loads the plugins and connects to every tool server, as `haumea serve` does at its start.
 */
export const toolsOf = (context: Context) =>
    Effect.gen(function* () {
        // No model is asked for the list, so a new setup needs no value for the model's endpoint and key yet: the
        // config is read as `haumea ask --offline` reads it, which names this command.
        const config = yield* readConfig(
            offlineEnv(context.env, context.cwd),
            context.cwd
        );

        const plugins = yield* loadPlugins({
            files: config.plugins ?? [],
            bundled: BUNDLED,
            reserved: RESERVED,
            settings: config.pluginSettings ?? {},
            handed: handedBy(envReferences(config), config.sources),
        });

        const { policy } = yield* policyOf(context);
        const servers = config.mcp ?? [];

        const owner = new Map(
            plugins.flatMap((plugin) =>
                plugin.tools.map((tool) => [tool.name, plugin.name])
            )
        );

        const names = servers.map((server) => server.name);

        const from = (tool: string): string => {
            const origin = originOf(tool, names, owner);

            return origin === undefined
                ? "tool server ?"
                : `${origin.kind === "plugin" ? "plugin" : "tool server"} ${origin.name}`;
        };

        return yield* Effect.gen(function* () {
            const { tools } = yield* Toolbox;
            const board = yield* (yield* HealthBoard).all;

            return {
                tools: tools.map((tool) =>
                    listed(tool, from(tool.name), policy)
                ),
                down: servers.flatMap((server) => {
                    const health = board[toolServerBoardName(server.name)];

                    return health === undefined || health.state === "ok"
                        ? []
                        : [{ name: server.name, problem: health.detail }];
                }),
            };
        }).pipe(
            Effect.provide(
                Toolbox.layer(
                    servers,
                    plugins.flatMap((plugin) => plugin.tools),
                    (index) => toolServerRedactor(envReferences(config), index)
                ).pipe(
                    Layer.provideMerge(HealthBoard.layer),
                    Layer.provide(
                        Layer.mergeAll(
                            FetchHttpClient.layer,
                            NodeServices.layer
                        )
                    )
                )
            ),
            Effect.scoped
        );
    }).pipe(
        Effect.mapError((error) => new Problem(error.message)),
        // The list is the output: the log lines of the parts stay out of it.
        Effect.provide(Logger.layer([]))
    );

const argumentLines = (
    tool: ListedTool,
    withText: boolean
): ReadonlyArray<string> => {
    const width = Math.max(
        0,
        ...tool.arguments.map((each) => each.name.length)
    );

    return tool.arguments.length === 0
        ? ["    it takes no argument"]
        : tool.arguments.map((each) =>
              `    ${each.name.padEnd(width)}   ${argumentText(each)}${withText && each.description !== undefined ? `   ${firstLine(each.description)}` : ""}`.trimEnd()
          );
};

/** One tool in the list: its name, how the Policy decides it, the first line of its description, its arguments. */
const short = (tool: ListedTool): string =>
    [
        `${tool.name}   ${tool.policy}`,
        ...(tool.description === ""
            ? []
            : [`    ${firstLine(tool.description)}`]),
        ...argumentLines(tool, false),
    ].join("\n");

/** One tool in full, with a line to try it. */
const full = (tool: ListedTool): string =>
    [
        `${tool.name} (${tool.from})`,
        `Policy: ${tool.policy}`,
        ...(tool.tier === undefined
            ? [
                  `  Let haumea call it: haumea policy tool ${tool.name} <read | auto | confirm | deny>`,
              ]
            : []),
        "",
        tool.description === "" ? "It has no description." : tool.description,
        "",
        "Arguments:",
        ...argumentLines(tool, true),
        "",
        "Try it with no model: haumea ask --offline, then type",
        `  ${tool.example}`,
    ].join("\n");

const downLines = (
    down: ReadonlyArray<{ readonly name: string; readonly problem: string }>
): ReadonlyArray<string> =>
    down.map(
        (server) =>
            `! The tool server ${server.name} did not connect, so its tools are not listed: ${server.problem}`
    );

/** List the tools, or show one in full. */
export const tools = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const { options, rest } = parse(words);

    if (rest.length > 1) throw usageProblem(["tools", ...rest]);

    const pattern = rest[0];
    const found = await Effect.runPromise(toolsOf(context));

    const shown =
        pattern === undefined
            ? found.tools
            : found.tools.filter((tool) => globMatches(pattern, tool.name));

    if (options.has("json")) {
        const json: Schema.Json = JSON.parse(
            JSON.stringify({ tools: shown, notConnected: found.down })
        );

        return context.say(JSON.stringify(json, null, 2));
    }

    const down = downLines(found.down);
    const one = shown[0];

    if (pattern !== undefined && !pattern.includes("*") && one !== undefined)
        return context.say([full(one), ...down].join("\n"));

    if (shown.length === 0)
        throw new Problem(
            [
                found.tools.length === 0
                    ? "This setup has no tool. Add a tool server with `haumea mcp add <name> <url>`, or write a plugin with `haumea plugin new <name> --tool`."
                    : `No tool ${pattern ?? ""}.${meantText(
                          pattern ?? "",
                          found.tools.map((tool) => tool.name),
                          "haumea tools "
                      )} The tools: ${found.tools.map((tool) => tool.name).join(", ")}.`,
                ...down,
            ].join("\n")
        );

    const unruled = shown.filter((tool) => tool.tier === undefined).length;

    context.say(
        [
            ...shown.map(short),
            "",
            `${shown.length} ${shown.length === 1 ? "tool" : "tools"}${unruled === 0 ? "" : `, ${unruled} with no rule: haumea policy tool <pattern> <read | auto | confirm | deny>`}. One in full, with a line to try it: haumea tools <name>`,
            ...down,
        ].join("\n")
    );
};
