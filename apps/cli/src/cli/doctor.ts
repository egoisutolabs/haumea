// `haumea doctor`: check the setup before the start, and say what a person must still do. It reads the config,
// loads the plugins and the Sources, connects to each tool server, and compares the tools with the Policy.
import { NodeServices } from "@effect/platform-node";
import { Effect, Layer, Logger } from "effect";
import { FetchHttpClient } from "effect/http";
import { readConfig } from "@haumea/core/app/config.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { outreachToolName } from "@haumea/core/core/models/destination.ts";
import { globMatches, unruledTools } from "@haumea/core/core/policy/tools.ts";
import { loadPlugins } from "@haumea/core/plugins/load.ts";
import { KINDS } from "@haumea/core/sources/catalog.ts";
import { loadInstances } from "@haumea/core/sources/registry/instances.ts";
import { Toolbox, toolServerBoardName } from "@haumea/core/tools/mcp.ts";
import { BUNDLED } from "../bundled.ts";
import { dashboardFiles } from "../package.ts";
import { paths, Problem, type Context } from "./context.ts";
import { policyOf } from "./policy-home.ts";

/** How many tool names one line shows. */
const SHOWN = 12;

const some = (names: ReadonlyArray<string>) =>
    names.length <= SHOWN
        ? names.join(", ")
        : `${names.slice(0, SHOWN).join(", ")} and ${names.length - SHOWN} more`;

/** The tools of each server, and the servers that did not connect with the cause. */
const connected = (servers: Parameters<typeof Toolbox.layer>[0]) =>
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
            Toolbox.layer(servers).pipe(
                Layer.provideMerge(HealthBoard.layer),
                Layer.provide(
                    Layer.mergeAll(FetchHttpClient.layer, NodeServices.layer)
                )
            )
        ),
        Effect.scoped
    );

/** The lines of the report, and how many of them a person must repair before the start. */
export const examine = (context: Context) =>
    Effect.gen(function* () {
        const lines: Array<string> = [];
        let problems = 0;

        const bad = (text: string) => {
            problems++;
            lines.push(`  ✗ ${text}`);
        };

        const good = (text: string) => lines.push(`  ✓ ${text}`);
        const note = (text: string) => lines.push(`  ! ${text}`);
        const { config: file } = paths(context);
        const config = yield* readConfig(context.env, context.cwd);

        good(`config ${file}`);

        const kinds = yield* loadPlugins(config.plugins ?? [], BUNDLED);

        for (const kind of kinds) good(`plugin kind ${kind.kind}`);

        const sources = yield* loadInstances(config.sources, [
            ...KINDS,
            ...kinds,
        ]);

        const { policy, where, revision } = yield* policyOf(context);

        good(
            `Policy ${revision === undefined ? "of the config file" : `revision ${revision} in ${where}`}, mode ${policy.mode}`
        );

        for (const source of sources) {
            const part = policy.sources[source.id];

            const route =
                source.routes === undefined
                    ? ""
                    : `, route /sources/${source.id} unless its settings say another`;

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

        const servers = yield* connected(config.mcp ?? []);
        const names = servers.flatMap((server) => server.tools);

        for (const server of servers)
            if (server.problem === undefined)
                good(
                    `tool server ${server.name}: ${server.tools.length} tools`
                );
            else bad(`tool server ${server.name}: ${server.problem}`);

        const callable = [
            ...names,
            ...(config.destinations ?? []).map((entry) =>
                outreachToolName(entry.id)
            ),
        ];

        const unruled = unruledTools(policy, callable);

        if (unruled.length > 0)
            note(
                `no tool rule names ${unruled.length} of ${callable.length} tools, so haumea cannot call them: ${some(unruled)}`
            );

        const idle = policy.tools
            .filter(
                (rule) => !callable.some((tool) => globMatches(rule.tool, tool))
            )
            .map((rule) => rule.tool);

        if (
            idle.length > 0 &&
            servers.every((server) => server.problem === undefined)
        )
            note(`tool rules that match no tool: ${some(idle)}`);

        const adminPort = config.http?.adminPort ?? 3979;

        if (adminPort === 0) note("the dashboard is off (http.adminPort is 0)");
        else if (dashboardFiles() === undefined)
            note("the dashboard's page is not built (pnpm build)");
        else good(`dashboard on http://127.0.0.1:${adminPort}`);

        return { lines, problems };
    }).pipe(
        // The report is the output: the log lines of the parts stay out of it.
        Effect.provide(Logger.layer([]))
    );

export const doctor = async (context: Context): Promise<void> => {
    const found = await Effect.runPromise(
        examine(context).pipe(
            Effect.catch((error) =>
                Effect.succeed({ lines: [`  ✗ ${error.message}`], problems: 1 })
            )
        )
    );

    context.say(found.lines.join("\n"));

    if (found.problems > 0)
        throw new Problem(
            `${found.problems} problem${found.problems === 1 ? "" : "s"} to repair before \`haumea serve\`.`
        );

    context.say("Ready: haumea serve");
};
