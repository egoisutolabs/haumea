// What `haumea serve` says when it is up, and when it stops: where it serves, the Policy's mode, how much it has
// (Sources, tools, plugins), each problem it knows at this moment as one plain line, and how to stop it.
import { HaumeaConfig } from "@haumea/core/app/config.ts";
import { homeDir } from "@haumea/core/app/home.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { PolicySource } from "@haumea/core/core/ports.ts";
import { isModelBoardName } from "@haumea/core/llm/health.ts";
import { Plugins } from "@haumea/core/plugins/load.ts";
import { Sources } from "@haumea/core/sources/registry.ts";
import { Toolbox } from "@haumea/core/tools/mcp.ts";
import { Context, Effect, Layer, Option, Ref } from "effect";
import { dashboardFiles, version } from "../package.ts";
import { listensOn } from "../ports.ts";
import { rawLog } from "./log.ts";
import { ModelStart } from "./model-start.ts";

const count = (number: number, one: string, many = `${one}s`): string =>
    `${number} ${number === 1 ? one : many}`;

/** The facts the banner is made of. */
export interface BannerFacts {
    readonly version: string;
    readonly home: string;
    readonly port: number;
    /** The address the Sources' port listens on (`http.host`), or nothing for every address of this machine. */
    readonly host?: string | undefined;
    /** The dashboard's port, or nothing when it is off or its page is not built. */
    readonly dashboard: number | undefined;
    readonly mode: string;
    readonly sources: number;
    readonly tools: number;
    /** The plugins of the setup itself, without those that come with the command. */
    readonly plugins: number;
    /** One sentence for each thing that does not work now. */
    readonly problems: ReadonlyArray<string>;
    /** Whether the raw log lines are printed too. */
    readonly raw: boolean;
}

const MODES = new Map([
    ["off", "off: it starts no work by itself"],
    [
        "observe",
        "observe: it says what it would do, and starts no work by itself",
    ],
    ["auto", "auto: it starts the work its rules allow"],
]);

/** The banner, as lines. */
export const bannerText = (facts: BannerFacts): string =>
    [
        `haumea ${facts.version} serves the home ${facts.home}.`,
        `  Sources and /health ${listensOn(facts.host, facts.port)}${facts.dashboard === undefined ? "; the dashboard is off" : `, the dashboard on http://127.0.0.1:${facts.dashboard}`}.`,
        `  The Policy's mode is ${MODES.get(facts.mode) ?? facts.mode}.`,
        `  ${count(facts.sources, "Source")}, ${count(facts.tools, "tool")}, ${count(facts.plugins, "plugin")} of this setup.`,
        ...facts.problems.map((problem) => `! ${problem}`),
        ...(facts.problems.length === 0
            ? []
            : [
                  "  haumea runs and takes each message. The dashboard's Overview shows each problem; `haumea doctor` checks the setup.",
              ]),
        facts.raw
            ? "Stop with Ctrl-C."
            : "Stop with Ctrl-C. From here on it prints warnings, errors, and a line for a message the Policy did not let start work; HAUMEA_LOG=info prints every log line.",
    ].join("\n");

/** What it says when it stops. */
export const STOPPED =
    "haumea stopped. Its work is in the state: the next `haumea serve` goes on with it.";

/**
 * Print the banner when every part is up, and one line when haumea stops. The problems are the models that did
 * not answer the check at the start, and each other part the health board does not show as working.
 */
export const Banner = Layer.effectDiscard(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;
        const policy = yield* (yield* PolicySource).current;
        const board = yield* (yield* HealthBoard).all;
        const adminPort = config.http?.adminPort ?? 3979;

        const others = Object.entries(board).flatMap(([name, entry]) =>
            entry.state === "ok" || isModelBoardName(name)
                ? []
                : [`${name}: ${entry.detail}`]
        );

        const text = bannerText({
            version: version(),
            home: homeDir(process.env),
            port: config.http?.port ?? 3978,
            host: config.http?.host,
            dashboard:
                adminPort === 0 || dashboardFiles() === undefined
                    ? undefined
                    : adminPort,
            mode: policy.mode,
            sources: (yield* Sources).instances.filter(
                (instance) => instance.enabled
            ).length,
            tools: (yield* Toolbox).tools.length,
            plugins: (yield* Plugins).filter(
                (plugin) => plugin.bundled !== true
            ).length,
            problems: [...(yield* ModelStart).problems, ...others],
            raw: rawLog(process.env) !== undefined,
        });

        yield* Effect.sync(() => console.log(text));

        // From here on haumea ran: its end is said (`StopLine`).
        const served = yield* Effect.serviceOption(Served);

        if (Option.isSome(served)) yield* Ref.set(served.value, true);
    })
);

/** Whether haumea came up: its banner was printed. A start that failed did not run, and so did not stop. */
export class Served extends Context.Service<Served, Ref.Ref<boolean>>()(
    "haumea/Served"
) {}

/**
 * Say that haumea stopped, after every part is closed: it is the first layer, so its end is the last. A start
 * that failed says nothing here: the cause comes first, then that haumea did not start (`start-failure.ts`).
 */
export const StopLine = Layer.effect(
    Served,
    Effect.gen(function* () {
        const served = yield* Ref.make(false);

        yield* Effect.addFinalizer(() =>
            Effect.flatMap(Ref.get(served), (ran) =>
                ran ? Effect.sync(() => console.log(STOPPED)) : Effect.void
            )
        );

        return served;
    })
);
