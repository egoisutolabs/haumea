// Tests of the real start: `src/serve.ts` as its own process on a new state file. They prove that the whole layer
// graph builds, that both listeners answer, and that a mistake in the config stops the start with its cause.
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

const SERVER = fileURLToPath(
    new URL(
        "../../../packages/core/test/support/mcp-server.mjs",
        import.meta.url
    )
);

/** A port that is free now. */
const freePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
        const probe = createServer();

        probe.once("error", reject);
        probe.listen(0, "127.0.0.1", () => {
            const { port } = Schema.decodeUnknownSync(
                Schema.Struct({ port: Schema.Number })
            )(probe.address());

            probe.close(() => resolve(port));
        });
    });

interface Started {
    readonly process: ChildProcess;
    readonly output: () => string;
    readonly exited: Promise<number | null>;
}

const running: Array<ChildProcess> = [];

/** Start haumea on `config`, written to a new directory with its state file. No model is ever called. */
const start = (
    config: Record<string, Schema.Json>,
    env: Readonly<Record<string, string>> = {}
): Started => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-start-"));
    const file = join(dir, "haumea.json");

    writeFileSync(
        file,
        JSON.stringify({ state: { path: join(dir, "haumea.db") }, ...config })
    );

    const child = spawn(process.execPath, ["src/serve.ts"], {
        cwd: ROOT,
        env: {
            PATH: process.env["PATH"] ?? "",
            HAUMEA_CONFIG: file,
            HOOK_SECRET: "s3cret",
            ...env,
        },
    });

    let text = "";

    child.stdout.on("data", (chunk: Buffer) => (text += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (text += chunk.toString()));
    running.push(child);

    return {
        process: child,
        output: () => text,
        exited: new Promise((resolve) => child.once("exit", resolve)),
    };
};

/**
 * Ask `url` until it answers, or fail with what the process wrote. A refused connection is the port not open yet,
 * and is tried again. A connection that is taken and then not answered is a fault of the start: the port must
 * open only when its routes are served, or a Source's first event would hang.
 */
const answered = async (url: string, started: Started): Promise<Response> => {
    for (let tries = 0; tries < 500; tries++) {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(5_000),
        }).catch((error: Error) => error);

        if (response instanceof Response) return response;

        if (response.name === "TimeoutError")
            throw new Error(
                `${url} took the request and did not answer it:\n${started.output()}`
            );

        if (started.process.exitCode !== null) break;

        await new Promise((resolve) => setTimeout(resolve, 20));
    }

    throw new Error(`no answer from ${url}:\n${started.output()}`);
};

const config = (port: number, adminPort: number) => ({
    http: { port, adminPort },
    models: {
        url: "http://127.0.0.1:9/v1",
        apiKey: "sk-not-used",
        worker: "worker",
        assessor: "assessor",
    },
    sources: {
        jenkins: {
            kind: "webhook",
            settings: {
                secret: "env:HOOK_SECRET",
                thread: "{job}",
                text: "{job}: {status}",
            },
        },
    },
    policy: {
        mode: "observe",
        rules: [],
        sources: { jenkins: { allowed: [], bots: [], admission: {} } },
        tools: [{ tool: "builds_echo", tier: "read" }],
    },
    mcp: [{ name: "builds", command: process.execPath, args: [SERVER] }],
});

afterEach(() => {
    for (const child of running.splice(0)) child.kill("SIGKILL");
});

describe("the start of haumea", () => {
    it("builds every part, answers on both listeners, and takes a webhook event only with its secret", async () => {
        const [port, adminPort] = [await freePort(), await freePort()];
        const started = start(config(port, adminPort));
        const base = `http://127.0.0.1:${port}`;

        const health = await answered(`${base}/health`, started);

        // The model endpoint of this config does not answer. haumea starts, and says so from its first answer.
        expect(await health.text()).toBe(
            "degraded: model: worker, model: assessor"
        );

        const ready = await fetch(`${base}/ready`);

        expect(ready.status).toBe(503);
        expect(await ready.json()).toMatchObject({
            ready: false,
            degraded: ["model: worker", "model: assessor"],
        });

        const post = (token: string) =>
            fetch(`${base}/sources/jenkins`, {
                method: "POST",
                headers: {
                    "content-type": "application/json",
                    "x-haumea-token": token,
                },
                body: JSON.stringify({ job: "api-build", status: "FAILURE" }),
            });

        expect((await post("wrong")).status).toBe(401);
        expect((await post("s3cret")).status).toBe(202);

        // The dashboard is a second listener; it shows the health of each part, the tool server too.
        const overview = await answered(
            `http://127.0.0.1:${adminPort}/api/overview`,
            started
        );

        const board = Object.keys(
            Schema.decodeUnknownSync(
                Schema.Struct({
                    health: Schema.Record(Schema.String, Schema.Json),
                })
            )(await overview.json()).health
        );

        expect(board).toEqual(
            expect.arrayContaining([
                "passes",
                "timers",
                "effects",
                "evals",
                "retention",
                "tools: builds",
            ])
        );

        // The event that got 202 is in the state: the dashboard can show its Thread.
        const thread = await fetch(
            `http://127.0.0.1:${adminPort}/api/thread?key=${encodeURIComponent("jenkins:api-build")}`
        );

        expect(JSON.stringify(await thread.json())).toContain(
            "api-build: FAILURE"
        );
    }, 30_000);

    it("does not start with a key the config does not know, or a secret that is not set, and says which", async () => {
        const [port, adminPort] = [await freePort(), await freePort()];

        const unknown = start({ ...config(port, adminPort), polcy: {} });

        expect(await unknown.exited).not.toBe(0);
        expect(unknown.output()).toContain("polcy");

        const good = config(port, adminPort);

        const unset = start({
            ...good,
            models: { ...good.models, apiKey: "env:NO_SUCH_KEY" },
        });

        expect(await unset.exited).not.toBe(0);
        expect(unset.output()).toContain("NO_SUCH_KEY");
    }, 30_000);

    it("sends its spans and log lines to the collector the config names, with the header it wants", async () => {
        const got: Array<{ path: string; key: string; body: string }> = [];

        // A collector: it takes what haumea posts and remembers it.
        const collector = createHttpServer((request, response) => {
            let body = "";

            request.on("data", (chunk: Buffer) => (body += chunk.toString()));
            request.on("end", () => {
                got.push({
                    path: request.url ?? "",
                    key: String(request.headers["x-collector-key"] ?? ""),
                    body,
                });
                response.writeHead(200, { "content-type": "application/json" });
                response.end("{}");
            });
        });

        const collectorPort = await freePort();

        await new Promise<void>((resolve) =>
            collector.listen(collectorPort, "127.0.0.1", resolve)
        );

        try {
            const [port, adminPort] = [await freePort(), await freePort()];

            const started = start({
                ...config(port, adminPort),
                observability: {
                    otlp: {
                        url: `http://127.0.0.1:${collectorPort}`,
                        headers: { "x-collector-key": "env:HOOK_SECRET" },
                    },
                },
            });

            await answered(`http://127.0.0.1:${port}/health`, started);

            const sent = (path: string) =>
                got.filter((entry) => entry.path === path);

            // The exporter sends in batches, some seconds apart.
            for (let tries = 0; tries < 200; tries++) {
                if (
                    sent("/v1/traces").length > 0 &&
                    sent("/v1/logs").length > 0
                )
                    break;

                await new Promise((resolve) => setTimeout(resolve, 100));
            }

            expect(sent("/v1/logs")[0]?.body).toContain('"haumea"');
            expect(sent("/v1/traces")[0]?.body).toContain('"haumea"');
            // The secret of the header came from the environment, as every secret of the config does.
            expect(sent("/v1/traces")[0]?.key).toBe("s3cret");
            // The collector gets every line, also those the terminal does not show by default.
            expect(
                sent("/v1/logs")
                    .map((entry) => entry.body)
                    .join("")
            ).toContain("mcp server connected");
            expect(started.output()).not.toContain("mcp server connected");
        } finally {
            collector.close();
        }
    }, 40_000);

    it("prints a start banner in plain words, the dead model as a problem, no raw log line, and one line when it stops", async () => {
        const [port, adminPort] = [await freePort(), await freePort()];
        const started = start(config(port, adminPort));

        await answered(`http://127.0.0.1:${port}/health`, started);

        for (let tries = 0; tries < 200; tries++) {
            if (started.output().includes("Stop with Ctrl-C.")) break;

            await new Promise((resolve) => setTimeout(resolve, 50));
        }

        const text = started.output();

        expect(text).toMatch(/haumea \S+ serves the home /);
        expect(text).toContain(
            `Sources and /health on every address of this machine, port ${port}, the dashboard on http://127.0.0.1:${adminPort}.`
        );
        expect(text).toContain(
            "The Policy's mode is observe: it says what it would do, and starts no work by itself."
        );
        expect(text).toContain("1 Source, 4 tools, 0 plugins of this setup.");
        expect(text).toContain(
            "! The model that does the work and the model that judges requests do not work: the model endpoint http://127.0.0.1:9/v1 does not answer"
        );
        expect(text).toContain("Stop with Ctrl-C.");
        expect(text).toContain("HAUMEA_LOG=info prints every log line");
        // No raw log line: no level, no fiber number, no "Listening on".
        expect(text).not.toMatch(/INFO|\(#\d+\)|Listening on/);

        started.process.kill("SIGINT");
        await started.exited;
        expect(started.output()).toContain(
            "haumea stopped. Its work is in the state: the next `haumea serve` goes on with it."
        );
    }, 30_000);

    it("listens on the one address `http.host` names, and its banner says that address", async () => {
        const [port, adminPort] = [await freePort(), await freePort()];
        const setup = config(port, adminPort);

        const started = start(
            { ...setup, http: { ...setup.http, host: "127.0.0.1" } },
            { HAUMEA_LOG: "info" }
        );

        await answered(`http://127.0.0.1:${port}/health`, started);

        for (let tries = 0; tries < 200; tries++) {
            if (started.output().includes("Stop with Ctrl-C.")) break;

            await new Promise((resolve) => setTimeout(resolve, 50));
        }

        expect(started.output()).toContain(
            `Sources and /health on 127.0.0.1:${port}, the dashboard on http://127.0.0.1:${adminPort}.`
        );
        // The listener's own line names the address it bound: not every address.
        expect(started.output()).toContain(
            `Listening on http://127.0.0.1:${port}`
        );
        expect(started.output()).not.toContain("every address");
    }, 30_000);

    it("prints every raw log line with HAUMEA_LOG=info", async () => {
        const [port, adminPort] = [await freePort(), await freePort()];

        const started = start(config(port, adminPort), {
            HAUMEA_LOG: "info",
        });

        await answered(`http://127.0.0.1:${port}/health`, started);

        for (let tries = 0; tries < 200; tries++) {
            if (started.output().includes("Stop with Ctrl-C.")) break;

            await new Promise((resolve) => setTimeout(resolve, 50));
        }

        expect(started.output()).toContain("mcp server connected");
        expect(started.output()).toMatch(/INFO/);
    }, 30_000);
});
