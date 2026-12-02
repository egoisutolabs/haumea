// `haumea serve` that cannot start for a reason a person can repair: one plain message that says what happened
// and what to change, the exit code 1, and no stack. Each test starts `src/serve.ts` as its own process.
import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import { command } from "../../src/cli/main.ts";
import { freePort } from "./home.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

const open: Array<{ readonly close: () => void }> = [];

afterEach(() => {
    for (const server of open.splice(0)) server.close();
});

/** A program that is not haumea listens on a port, on the address haumea would bind. */
const takenPort = async (host: string | undefined): Promise<number> => {
    const port = await freePort();
    const other = createServer();

    await new Promise<void>((resolve) => other.listen({ port, host }, resolve));
    open.push(other);

    return port;
};

/** A new home with a config of two free ports, changed by `change`. */
const homeWith = async (
    change: (
        config: Record<string, Schema.Json>,
        directory: string
    ) => Record<string, Schema.Json> = (config) => config
) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-start-failure-"));
    const file = join(directory, "haumea.json");

    const config = {
        http: { port: await freePort(), adminPort: await freePort() },
        models: {
            url: "http://127.0.0.1:9/v1",
            apiKey: "sk-not-used",
            worker: "worker",
            assessor: "assessor",
        },
        sources: {},
        policy: { mode: "observe", rules: [], sources: {}, tools: [] },
    };

    writeFileSync(file, JSON.stringify(change(config, directory)));

    return { directory, file };
};

/** Start haumea on the home and wait for its end. Answers the exit code and everything it wrote. */
const ended = (file: string) =>
    new Promise<{ readonly code: number | null; readonly text: string }>(
        (resolve) => {
            const child = spawn(process.execPath, ["src/serve.ts"], {
                cwd: ROOT,
                env: { PATH: process.env["PATH"] ?? "", HAUMEA_CONFIG: file },
            });

            let text = "";

            child.stdout.on("data", (chunk: Buffer) => (text += chunk));
            child.stderr.on("data", (chunk: Buffer) => (text += chunk));
            child.once("exit", (code) => resolve({ code, text }));
            // A start that does not fail would serve for ever: the test must not.
            const limit = setTimeout(() => child.kill(), 30_000);

            child.once("exit", () => clearTimeout(limit));
        }
    );

/** What no message for a person holds: a stack line, or the name of an error class. */
const INTERNALS = /^\s+at .+:\d+|ServeError|EADDRINUSE|EACCES|SchemaError/m;

describe("haumea serve that cannot start", () => {
    it.each([
        ["port", "http.port", "the Sources and /health", undefined],
        ["adminPort", "http.adminPort", "the dashboard", "127.0.0.1"],
    ])(
        "says which port is taken, that another program uses it, and that %s is `%s`",
        async (field, key, use, host) => {
            const port = await takenPort(host);

            const at = await homeWith((config) => ({
                ...config,
                http: { ...Object(config["http"]), [field]: port },
            }));

            const { code, text } = await ended(at.file);

            expect(text).toContain(
                `Port ${port} (${use}) is in use: another program listens on it. Stop that program, or set another port as \`${key}\` in ${at.file}.`
            );
            // The cause, then that it did not start. It never ran, so it did not "stop".
            expect(text.trimEnd().endsWith("haumea did not start.")).toBe(true);
            expect(text).not.toContain("haumea stopped");
            expect(text).not.toMatch(INTERNALS);
            expect(code).toBe(1);
        }
    );

    it("changes nothing in the state when a port is taken: the Policy is still the one of the config file", async () => {
        const port = await takenPort(undefined);

        const at = await homeWith((config) => ({
            ...config,
            http: { ...Object(config["http"]), port },
        }));

        const { code } = await ended(at.file);

        expect(code).toBe(1);

        const said: Array<string> = [];

        const shown = await command(
            {
                env: { HAUMEA_CONFIG: at.file },
                cwd: at.directory,
                say: (text) => void said.push(text),
                readSecret: async () => "",
            },
            ["policy"]
        );

        expect(shown).toBe(0);
        // A stored Policy would be "Policy revision 1, in <the state file>".
        expect(said.join("\n")).toContain(`Policy, in ${at.file}`);
    });

    it("names the lock file and the process when another haumea serves this home", async () => {
        const at = await homeWith();
        const lock = join(at.directory, "state", "haumea.db.lock");

        // The lock of a process that runs: the one that started this test.
        mkdirSync(join(at.directory, "state"));
        writeFileSync(lock, `${process.ppid}\n`);

        const { code, text } = await ended(at.file);

        expect(text).toContain(
            `Another haumea (process ${process.ppid}) serves this home: it holds the lock ${lock}. One haumea serves one home.`
        );
        expect(text).toContain("HAUMEA_HOME");
        expect(text).not.toMatch(INTERNALS);
        expect(code).toBe(1);
    });

    it("says which directory it cannot write when the state directory is closed to it", async () => {
        const at = await homeWith();
        const state = join(at.directory, "state");

        mkdirSync(state);
        chmodSync(state, 0o500);

        const { code, text } = await ended(at.file);

        chmodSync(state, 0o700);
        expect(text).toContain(`haumea cannot write its state in ${state}`);
        expect(text).toContain("`state.path`");
        expect(text).not.toMatch(INTERNALS);
        expect(code).toBe(1);
    });

    it("gives the plugin's own message when a plugin does not load", async () => {
        const at = await homeWith((config, directory) => {
            mkdirSync(join(directory, "plugins"));
            writeFileSync(
                join(directory, "plugins", "broken.mjs"),
                'throw new Error("the pager token is not set");'
            );

            return config;
        });

        const { code, text } = await ended(at.file);

        expect(text).toContain("broken.mjs");
        expect(text).toContain("the pager token is not set");
        expect(text).toContain("haumea did not start.");
        expect(text).not.toMatch(INTERNALS);
        expect(code).toBe(1);
    });

    it("explains a config mistake as the other commands do", async () => {
        const at = await homeWith((config) => ({
            ...config,
            http: { prot: 4100 },
        }));

        const { code, text } = await ended(at.file);

        expect(text).toContain(
            `${at.file} has a mistake: \`http.prot\` is not a key of the config. Did you mean \`http.port\`?`
        );
        expect(text).not.toMatch(INTERNALS);
        expect(code).toBe(1);
    });
});

describe("haumea serve on a config with a mistake", () => {
    it("says the mistake first, then that haumea did not start", async () => {
        const at = await homeWith((config) => ({ ...config, htpp: {} }));
        const said: Array<string> = [];

        const code = await command(
            {
                env: {
                    HAUMEA_CONFIG: at.file,
                    PATH: process.env["PATH"],
                    LITELLM_API_KEY: "k",
                },
                cwd: at.directory,
                say: (text) => said.push(text),
                readSecret: () => Promise.resolve(""),
            },
            ["serve"]
        );

        expect(code).toBe(1);
        expect(said.join("\n")).toMatch(
            /has a mistake: `htpp` is not a key of the config\.[^\n]*\nhaumea did not start\.$/
        );
    });
});
