// What `haumea serve` says when it is up (`serve/banner.ts`) after it asked each model one time
// (`serve/model-start.ts`): where it serves, the Policy's mode, how much it has, and one plain line for each part
// that does not work now. A model that does not answer does not stop the start.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { HaumeaConfig, readConfig } from "@haumea/core/app/config.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { PolicySource } from "@haumea/core/core/ports.ts";
import { configuredPlugins } from "@haumea/core/plugins/load.ts";
import { Sources } from "@haumea/core/sources/registry.ts";
import { Toolbox } from "@haumea/core/tools/mcp.ts";
import { Effect, Layer, Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BUNDLED } from "../../src/bundled.ts";
import { RESERVED } from "../../src/cli/host-commands.ts";
import {
    Banner,
    bannerText,
    STOPPED,
    StopLine,
    type BannerFacts,
} from "../../src/serve/banner.ts";
import { ModelStartCheck } from "../../src/serve/model-start.ts";
import { freePort, started } from "../operator/home.ts";

const open: Array<{ readonly close: () => void }> = [];

afterEach(() => {
    for (const server of open.splice(0)) server.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

const FACTS: BannerFacts = {
    version: "1.2.3",
    home: "/home/haumea",
    port: 3978,
    dashboard: 3979,
    mode: "observe",
    sources: 2,
    tools: 5,
    plugins: 0,
    problems: [],
    raw: false,
};

describe("the banner of haumea serve", () => {
    it("says where it serves, the mode in words, what it has, and how to stop it", () => {
        expect(bannerText(FACTS)).toBe(
            [
                "haumea 1.2.3 serves the home /home/haumea.",
                "  Sources and /health on every address of this machine, port 3978, the dashboard on http://127.0.0.1:3979.",
                "  The Policy's mode is observe: it says what it would do, and starts no work by itself.",
                "  2 Sources, 5 tools, 0 plugins of this setup.",
                "Stop with Ctrl-C. From here on it prints warnings, errors, and a line for a message the Policy did not let start work; HAUMEA_LOG=info prints every log line.",
            ].join("\n")
        );
    });

    it("says that the dashboard is off, and counts one of each without a plural", () => {
        const text = bannerText({
            ...FACTS,
            dashboard: undefined,
            sources: 1,
            tools: 1,
            plugins: 1,
        });

        expect(text).toContain(
            "Sources and /health on every address of this machine, port 3978; the dashboard is off."
        );
        // An address of the config is said as it is; the two "any" addresses are every address.
        expect(bannerText({ ...FACTS, host: "127.0.0.1" })).toContain(
            "Sources and /health on 127.0.0.1:3978, the dashboard"
        );
        expect(bannerText({ ...FACTS, host: "::1" })).toContain(
            "Sources and /health on [::1]:3978,"
        );
        expect(bannerText({ ...FACTS, host: "0.0.0.0" })).toContain(
            "Sources and /health on every address of this machine, port 3978,"
        );
        expect(text).toContain("  1 Source, 1 tool, 1 plugin of this setup.");
    });

    it("says of a setup with no Source that it has none", () => {
        expect(bannerText({ ...FACTS, sources: 0 })).toContain("  0 Sources, ");
    });

    it.each([
        ["off", "off: it starts no work by itself"],
        ["auto", "auto: it starts the work its rules allow"],
        ["later", "later"],
    ])("says of the mode %s: %s", (mode, words) => {
        expect(bannerText({ ...FACTS, mode })).toContain(
            `  The Policy's mode is ${words}.`
        );
    });

    it("marks each problem with `!`, and says that haumea runs and where the problems are shown", () => {
        const lines = bannerText({
            ...FACTS,
            problems: ["The model does not work.", "tool server builds: gone"],
        }).split("\n");

        expect(lines.slice(4, 7)).toEqual([
            "! The model does not work.",
            "! tool server builds: gone",
            "  haumea runs and takes each message. The dashboard's Overview shows each problem; `haumea doctor` checks the setup.",
        ]);
    });

    it("does not say that it prints warnings only when the raw log lines are printed", () => {
        expect(
            bannerText({ ...FACTS, raw: true })
                .split("\n")
                .at(-1)
        ).toBe("Stop with Ctrl-C.");
    });
});

/** A model endpoint that lists the models `w` and `a`. */
const endpoint = async (): Promise<string> => {
    const server = createServer((_request, response) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ data: [{ id: "w" }, { id: "a" }] }));
    });

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve)
    );
    open.push(server);

    const { port } = Schema.decodeUnknownSync(
        Schema.Struct({ port: Schema.Number })
    )(server.address());

    return `http://127.0.0.1:${port}/v1`;
};

/**
 * Bring up the model check and the banner on a home, as `haumea serve` does after its other parts, with one tool
 * server that did not connect. Answers what was printed and the health board.
 */
const served = async (at: Awaited<ReturnType<typeof started>>) => {
    const printed = vi.spyOn(console, "log").mockImplementation(() => {});

    vi.stubEnv("HAUMEA_HOME", at.directory);

    const config = await Effect.runPromise(
        readConfig(at.context.env, at.directory)
    );

    const Parts = Layer.mergeAll(
        Layer.succeed(Sources, { instances: [] }),
        Layer.succeed(Toolbox, { tools: [] }),
        Layer.succeed(PolicySource, { current: Effect.succeed(config.policy) }),
        Layer.effectDiscard(
            Effect.flatMap(HealthBoard, (board) =>
                board.report(
                    "tool server builds",
                    "degraded",
                    "it did not connect"
                )
            )
        )
    ).pipe(Layer.provideMerge(HealthBoard.layer));

    const App = Banner.pipe(
        Layer.provideMerge(ModelStartCheck),
        Layer.provideMerge(Parts),
        Layer.provideMerge(configuredPlugins(BUNDLED, RESERVED)),
        Layer.provideMerge(Layer.succeed(HaumeaConfig, config)),
        Layer.provide(StopLine)
    );

    const board = await Effect.runPromise(
        Effect.flatMap(HealthBoard, (health) => health.all).pipe(
            Effect.provide(App)
        )
    );

    const lines = printed.mock.calls.map((call) => String(call[0]));

    return { board, banner: lines[0] ?? "", last: lines.at(-1) };
};

describe("haumea serve, when it is up", () => {
    it("starts with a model endpoint that does not answer: one line names both roles and the cause, and both are degraded", async () => {
        const closed = await freePort();
        const at = await started(`http://127.0.0.1:${closed}/v1`);

        at.edit((config) => ({
            ...config,
            http: { port: at.port, adminPort: 0 },
        }));

        const { banner, board, last } = await served(at);
        const cause = `he model endpoint http://127.0.0.1:${closed}/v1 does not answer: the connection is refused: nothing listens there. Check its address (\`models.url\`, or the plugin that gives this model) and that the endpoint runs.`;

        expect(banner).toContain(`serves the home ${at.directory}.`);
        expect(banner).toContain(
            `Sources and /health on every address of this machine, port ${at.port}; the dashboard is off.`
        );
        expect(banner).toContain(
            `! The model that does the work and the model that judges requests do not work: t${cause}`
        );
        // A part that is no model is shown by its name; a model is not shown twice.
        expect(banner).toContain("! tool server builds: it did not connect");
        expect(banner.match(/^!/gm)).toHaveLength(2);
        expect(banner).toContain("haumea runs and takes each message.");
        expect(board["model: worker"]).toMatchObject({
            state: "degraded",
            detail: `T${cause}`,
        });
        expect(board["model: assessor"]?.state).toBe("degraded");
        expect(last).toBe(STOPPED);
    });

    it("names only the role whose model does not answer when the other runs on a plugin's model", async () => {
        const closed = await freePort();
        const at = await started(`http://127.0.0.1:${closed}/v1`);

        mkdirSync(join(at.directory, "plugins"), { recursive: true });
        writeFileSync(
            join(at.directory, "plugins", "local.mjs"),
            'export default (haumea) => haumea.plugin({ name: "local", models: [haumea.model({ name: "judge", generate: () => haumea.Effect.sync(() => ({ text: "ok" }) )})] });\n'
        );
        at.edit((config) => ({
            ...config,
            models: { ...Object(config["models"]), assessor: "plugin:judge" },
        }));

        const { banner, board } = await served(at);

        expect(banner).toContain(
            `! The model that does the work does not work: the model endpoint http://127.0.0.1:${closed}/v1 does not answer`
        );
        expect(banner).not.toContain("judges requests");
        expect(banner).toContain("1 plugin of this setup.");
        expect(board["model: worker"]?.state).toBe("degraded");
        expect(board["model: assessor"]).toMatchObject({
            state: "ok",
            detail: "answered the check at the start; no request yet",
        });
    });

    it("has no line for the models when the endpoint answers, and says when the raw log is printed", async () => {
        const at = await started(await endpoint());

        vi.stubEnv("HAUMEA_LOG", "info");

        const { banner, board } = await served(at);

        expect(banner).not.toContain("model");
        expect(banner.match(/^!.*/gm)).toEqual([
            "! tool server builds: it did not connect",
        ]);
        expect(banner.split("\n").at(-1)).toBe("Stop with Ctrl-C.");
        expect(board["model: worker"]?.state).toBe("ok");
        expect(board["model: assessor"]?.state).toBe("ok");
    });
});
