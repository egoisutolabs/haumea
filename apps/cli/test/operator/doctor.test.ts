// `haumea doctor` says "Ready" only when `haumea serve` would start and work: the model endpoint answers with
// this key, the two ports are free, no other haumea serves the home, and the state can be written.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createServer as listen } from "node:net";
import { join } from "node:path";
import { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { closedBy } from "../../src/ports.ts";
import { freePort, home, started } from "./home.ts";

const SERVER = fileURLToPath(
    new URL(
        "../../../../packages/core/test/support/mcp-server.mjs",
        import.meta.url
    )
);

const open: Array<{ readonly close: () => void }> = [];

afterEach(() => {
    for (const server of open.splice(0)) server.close();
});

const portOf = (server: Server): number =>
    Schema.decodeUnknownSync(Schema.Struct({ port: Schema.Number }))(
        server.address()
    ).port;

/** A model endpoint that answers `/v1/models` with `status`, and lists the models `ids`. */
const endpoint = async (status: number, ids: ReadonlyArray<string>) => {
    const asked: Array<string> = [];

    const server = createServer((request, response) => {
        asked.push(`${request.url} ${request.headers.authorization}`);
        response.writeHead(status, { "content-type": "application/json" });
        response.end(JSON.stringify({ data: ids.map((id) => ({ id })) }));
    });

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve)
    );
    open.push(server);

    return { url: `http://127.0.0.1:${portOf(server)}/v1`, asked };
};

describe("haumea doctor, on what serve needs", () => {
    it("is ready when the endpoint answers with this key, the ports are free and the state can be written", async () => {
        const model = await endpoint(200, ["w", "a"]);
        const at = await started(model.url);

        expect(await at.run("doctor")).toBe(0);
        expect(model.asked).toEqual(["/v1/models Bearer k"]);
        expect(at.said()).toContain(
            `✓ the model endpoint ${model.url} answers`
        );
        expect(at.said()).toContain(`✓ port ${at.port} is free`);
        expect(at.said()).toContain(`✓ port ${at.adminPort} is free`);
        expect(at.said()).toContain("✓ no other haumea serves this home");
        expect(at.said()).toContain("can be written");
        expect(at.said()).toMatch(/Ready: haumea serve$/);
    });

    it("is not ready when the model endpoint does not answer, and says the address and what to check", async () => {
        const closed = await freePort();
        const at = await started(`http://127.0.0.1:${closed}/v1`);

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            `! the model endpoint http://127.0.0.1:${closed}/v1 does not answer: the connection is refused`
        );
        expect(at.said()).toContain("`models.url`");
        // The start does not stop for a model: the line and the last line say what is true of `haumea serve`.
        expect(at.said()).toContain(
            "and that the endpoint runs. `haumea serve` starts, and takes no work until the model answers."
        );
        expect(at.said()).not.toContain("✗");
        expect(at.said().split("\n").at(-1)).toBe(
            "`haumea serve` starts on this setup, and takes no work until the model line above is repaired."
        );
        expect(at.said()).not.toContain("Ready");
    });

    it("is not ready when the endpoint refuses the key", async () => {
        const model = await endpoint(401, []);
        const at = await started(model.url);

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain("refuses the key (it answers 401)");
        expect(at.said()).toContain("`models.apiKey`");
        // The key is checked, never shown.
        expect(at.said()).not.toMatch(/Bearer|\bk\b(?=\s*$)/m);
    });

    it("notes a model that the endpoint does not list", async () => {
        const model = await endpoint(200, ["w", "other"]);
        const at = await started(model.url);

        expect(await at.run("doctor")).toBe(0);
        expect(at.said()).toMatch(
            /! the model endpoint .* does not list a: .*It lists: w, other\./
        );
    });

    it("is not ready when a port is taken, and names the port and the config key that changes it", async () => {
        const model = await endpoint(200, ["w", "a"]);
        const at = await started(model.url);
        const other = listen();

        await new Promise<void>((resolve) =>
            other.listen(at.adminPort, "127.0.0.1", resolve)
        );
        open.push(other);

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            `✗ port ${at.adminPort} (the dashboard) is in use by another program`
        );
        expect(at.said()).toContain("`http.adminPort`");
        expect(at.said()).toContain(`✓ port ${at.port} is free`);
    });

    it("says that a haumea serves this home already, and does not say Ready", async () => {
        const model = await endpoint(200, ["w", "a"]);
        const at = await started(model.url);
        const lock = join(at.directory, "state", "haumea.db.lock");

        // The lock of a process that runs: the one that started this test.
        mkdirSync(join(at.directory, "state"), { recursive: true });
        writeFileSync(lock, `${process.ppid}\n`);

        expect(await at.run("doctor")).toBe(0);
        expect(at.said()).toContain(
            `! a haumea serves this home now (process ${process.ppid}, lock ${lock})`
        );
        expect(at.said()).not.toContain("Ready");
        expect(at.said()).toContain("A haumea serves this home already");
    });

    it("is not ready when the state directory cannot be written", async () => {
        const model = await endpoint(200, ["w", "a"]);
        const at = await started(model.url);
        const state = join(at.directory, "state");

        mkdirSync(state, { recursive: true });
        chmodSync(state, 0o500);

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            `✗ the state directory ${state} cannot be written by this user`
        );
        expect(at.said()).toContain("`state.path`");
        chmodSync(state, 0o700);
    });

    it("skips the network checks with --offline, and says so", async () => {
        const at = await started("http://127.0.0.1:9/v1");

        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(at.said()).toContain(
            "! not checked (--offline): whether the model endpoint answers, whether a tool server at a URL answers, and whether the two ports are free"
        );
        expect(at.said()).toContain(
            "Ready as far as checked without the network: haumea serve"
        );
    });

    it("calls no URL with --offline: a tool server at a URL is not asked, one that is a command is started", async () => {
        let calls = 0;

        const remote = createServer((_request, response) => {
            calls++;
            response.writeHead(500).end();
        });

        await new Promise<void>((resolve) =>
            remote.listen(0, "127.0.0.1", resolve)
        );

        open.push(remote);

        const port = portOf(remote);
        const at = await started();

        await at.run("mcp", "add", "far", `http://127.0.0.1:${port}/mcp`);
        await at.run("mcp", "add", "builds", "--", process.execPath, SERVER);
        // A rule for a tool of the server that was not asked is not called one that matches no tool.
        await at.run("policy", "tool", "far_*", "read");
        at.clear();

        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(calls).toBe(0);
        expect(at.said()).toContain("· tool server far: not asked (offline)");
        expect(at.said()).toMatch(/✓ tool server builds: \d+ tools/);
        expect(at.said()).not.toContain("tool rules that match no tool");

        at.clear();
        expect(await at.run("doctor", "--help")).toBe(0);
        expect(at.said()).toContain(
            "call no URL: not the model endpoint, not a tool server at a URL"
        );
        expect(at.said()).toContain(
            "It still starts each tool server that is a command"
        );
    }, 60_000);

    it("names the command that removes a tool rule that matches no tool", async () => {
        const at = await started();

        await at.run("policy", "tool", "builds_typo_*", "read");
        at.clear();
        await at.run("doctor", "--offline");

        expect(at.said()).toContain(
            "tool rules that match no tool: builds_typo_*. Remove one with `haumea policy tool 'builds_typo_*' --remove`."
        );
    });
});

/** A model endpoint that does with each request what `handle` does. */
const endpointThat = async (
    handle: Parameters<typeof createServer>[1] & {}
): Promise<string> => {
    const server = createServer(handle);

    await new Promise<void>((resolve) =>
        server.listen(0, "127.0.0.1", resolve)
    );
    open.push({
        close: () => {
            server.closeAllConnections();
            server.close();
        },
    });

    return `http://127.0.0.1:${portOf(server)}/v1`;
};

describe("haumea doctor, on a model endpoint that answers in its own way", () => {
    it("takes an endpoint that has no list of models as one that answers", async () => {
        const url = await endpointThat((_request, response) => {
            response.writeHead(404, { "content-type": "text/plain" });
            response.end("no such route");
        });

        const at = await started(url);

        expect(await at.run("doctor")).toBe(0);
        expect(at.said()).toContain(`✓ the model endpoint ${url} answers`);
        expect(at.said()).not.toContain("does not list");
    });

    it("has no note on the models when the answer is no list of models", async () => {
        const url = await endpointThat((_request, response) => {
            response.writeHead(200, { "content-type": "text/html" });
            response.end("<html>ok</html>");
        });

        const at = await started(url);

        expect(await at.run("doctor")).toBe(0);
        expect(at.said()).not.toContain("does not list");
        expect(at.said()).toMatch(/Ready: haumea serve$/);
    });

    it("notes both role models when the endpoint lists no model", async () => {
        const model = await endpoint(200, []);
        const at = await started(model.url);

        expect(await at.run("doctor")).toBe(0);
        expect(at.said()).toMatch(
            /! the model endpoint .* does not list w and a: a request to a model it does not know fails\. It lists: no model\./
        );
    });

    it("is not ready when the endpoint closes the connection without an answer", async () => {
        const url = await endpointThat((request) => request.socket.destroy());
        const at = await started(url);

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            `! the model endpoint ${url} does not answer: the connection failed. Check its address`
        );
    });

    it("is not ready when the endpoint takes the request and gives no answer in five seconds", async () => {
        const url = await endpointThat(() => undefined);
        const at = await started(url);

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            `! the model endpoint ${url} does not answer: no answer in 5 seconds.`
        );
    });

    it("says that the address is not one for HTTP when its port is one a browser refuses", async () => {
        const at = await started("http://127.0.0.1:9/v1");

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            "! the model endpoint http://127.0.0.1:9/v1 does not answer: the port of this address is not one for HTTP."
        );
    });
});

describe("haumea doctor, on the address of the Sources' port", () => {
    it("notes a port on every address, and says the one address the config names", async () => {
        const at = await started();

        await at.run("doctor", "--offline");
        expect(at.said()).toContain(
            `! the Sources' port listens on every address of this machine, port ${at.port}: every computer that reaches this one reaches it. Behind a proxy on this computer, set \`http.host\` to 127.0.0.1; in a container, leave it.`
        );

        at.edit((config) => ({
            ...config,
            http: { port: at.port, adminPort: at.adminPort, host: "127.0.0.1" },
        }));
        at.clear();
        await at.run("doctor", "--offline");
        expect(at.said()).toContain(
            `· the Sources' port listens on 127.0.0.1:${at.port}`
        );
        expect(at.said()).not.toContain("every address");
    });

    it("is not ready when the machine has no such address", async () => {
        const model = await endpoint(200, ["w", "a"]);
        const at = await started(model.url);

        // An address of the documentation range (RFC 5737): no interface of a computer has it.
        at.edit((config) => ({
            ...config,
            http: { port: at.port, adminPort: at.adminPort, host: "192.0.2.1" },
        }));

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            "✗ haumea cannot listen on the address 192.0.2.1 (the Sources and /health): this machine has no such address. Set `http.host`"
        );
    });
});

describe("a model address that is no address", () => {
    it("names the setting, what is wrong with the value, and an example", async () => {
        const at = await started("litellm.internal:4000/v1");

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            `✗ ${at.file} has a mistake: \`models.url\` must be the address of the model endpoint, such as https://litellm.example/v1, and the text "litellm.internal:4000/v1" has no http:// or https:// at its start.`
        );
        expect(at.said()).not.toContain("Invalid URL");

        // `haumea serve` and `haumea ask` say the same before they start.
        at.clear();
        expect(await at.run("ask")).toBe(1);
        expect(at.said()).toContain("`models.url` must be the address");
    });

    it("names the secret that holds it, and never shows its value", async () => {
        const at = home(async () => "ftp://user:hunter2@files.example");

        await at.run("init");
        await at.run("secret", "set", "LITELLM_URL");
        await at.run("secret", "set", "LITELLM_API_KEY");
        at.clear();

        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain(
            "`models.url` must be the address of the model endpoint, such as https://litellm.example/v1, and the value of the secret LITELLM_URL starts with ftp://, and a model endpoint is reached over http:// or https://. Store the address: haumea secret set LITELLM_URL"
        );
        expect(at.said()).not.toContain("hunter2");
    });
});

describe("haumea doctor, before the model's secrets are stored", () => {
    it("is ready for `ask --offline` only, and names each secret to store", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(at.said()).toContain(
            "! the model's secrets LITELLM_URL and LITELLM_API_KEY are not set: `haumea serve` needs them (haumea secret set LITELLM_URL); `haumea ask --offline` does not"
        );
        expect(at.said().split("\n").at(-1)).toBe(
            "Ready for `haumea ask --offline`. Before `haumea serve`, set the model's secrets: haumea secret set LITELLM_URL, haumea secret set LITELLM_API_KEY"
        );

        // With the network checks it is a problem: `haumea serve` would not start.
        at.clear();
        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain(
            "These secrets are not set, or are empty: LITELLM_URL (for `models.url`), LITELLM_API_KEY (for `models.apiKey`)."
        );
        expect(at.said()).toContain(
            "1 problem to repair before `haumea serve`."
        );
    });

    it("says it of the one secret that is left", async () => {
        const at = home(async () => "http://127.0.0.1:9/v1");

        await at.run("init");
        await at.run("secret", "set", "LITELLM_URL");
        at.clear();
        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(at.said()).toContain(
            "! the model's secret LITELLM_API_KEY is not set: `haumea serve` needs it (haumea secret set LITELLM_API_KEY); `haumea ask --offline` does not"
        );
        expect(at.said().split("\n").at(-1)).toBe(
            "Ready for `haumea ask --offline`. Before `haumea serve`, set the model's secret: haumea secret set LITELLM_API_KEY"
        );
    });
});

describe("what doctor says of the plugins a setting names", () => {
    it("names a plugin's model by its name, not as `custom`, and notes settings for a plugin that is not there", async () => {
        const at = await started();

        mkdirSync(join(at.directory, "plugins"), { recursive: true });
        writeFileSync(
            join(at.directory, "plugins", "local.mjs"),
            'export default (haumea) => haumea.plugin({ name: "local", models: [haumea.model({ name: "rules", generate: () => haumea.Effect.sync(() => ({ text: "ok" }) )})] });\n'
        );
        at.edit((config) => ({
            ...config,
            models: {
                ...Object(config["models"]),
                worker: "plugin:rules",
                assessor: "plugin:rules",
            },
            pluginSettings: { locl: { speed: 1 } },
        }));

        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(at.said()).toContain(
            "· model worker: the plugin's model rules (plugin:rules), not asked (offline)"
        );
        expect(at.said()).not.toContain("custom");
        expect(at.said()).toContain(
            "! `pluginSettings.locl` is for a plugin locl, and no such plugin is loaded: the settings do nothing."
        );

        // A role that names a model no plugin gives stops the start: that one is a `✗`.
        at.edit((config) => ({
            ...config,
            models: { ...Object(config["models"]), worker: "plugin:rulez" },
        }));
        at.clear();
        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain(
            "✗ The worker model names plugin:rulez, which no plugin gives. Available plugin models: rules."
        );
    });
});

describe("a port for every address", () => {
    it("is not free when another program listens on it at the loopback address alone", async () => {
        const port = await freePort();
        const other = listen();

        await new Promise<void>((resolve) =>
            other.listen({ port, host: "127.0.0.1" }, resolve)
        );

        try {
            // No `host`: every address. The system would let this process listen beside the other one.
            expect(await closedBy(port, undefined)).toBe("EADDRINUSE");
            expect(await closedBy(await freePort(), undefined)).toBeUndefined();
        } finally {
            await new Promise((resolve) => other.close(resolve));
        }
    });
});
