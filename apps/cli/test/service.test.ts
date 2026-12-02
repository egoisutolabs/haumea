// Tests of `haumea init` at a terminal and of `haumea service`: a person gets a haumea that runs, and keeps running.
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { readConfig } from "@haumea/core/app/config.ts";
import type { Context } from "../src/cli/context.ts";
import { command } from "../src/cli/main.ts";
import { plist, unit } from "../src/cli/service.ts";

/** A new home directory and a computer that records what the command asks of it. */
const home = (
    platform: string,
    answers: {
        readonly typed?: ReadonlyArray<string>;
        readonly code?: number;
    } = {}
) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-service-"));
    const userHome = mkdtempSync(join(tmpdir(), "haumea-user-"));
    const said: Array<string> = [];
    const ran: Array<string> = [];
    const typed = [...(answers.typed ?? [])];

    const next = () => Promise.resolve(typed.shift() ?? "");

    const plain: Context = {
        env: { HAUMEA_HOME: directory, PATH: "/usr/bin" },
        cwd: directory,
        say: (text) => said.push(text),
        readSecret: next,
        system: {
            platform,
            userHome,
            uid: 501,
            command: ["/opt/node", "/opt/haumea/bin/haumea.mjs"],
            run: (file, args) => {
                ran.push([file, ...args].join(" "));

                return Promise.resolve({
                    code: answers.code ?? 0,
                    text: "state = running\n",
                });
            },
        },
    };

    // A person is at the terminal only when the test types answers.
    const context: Context =
        answers.typed === undefined ? plain : { ...plain, ask: next };

    return {
        directory,
        userHome,
        context,
        ran,
        said: () => said.join("\n"),
        run: (...words: ReadonlyArray<string>) => command(context, words),
    };
};

describe("haumea init at a terminal", () => {
    it("asks for the model, stores its address and key, and leaves a config that starts", async () => {
        const at = home("darwin", {
            typed: ["http://127.0.0.1:9/v1", "k-secret", "", "small-model"],
        });

        expect(await at.run("init")).toBe(0);

        const config = await Effect.runPromise(
            readConfig(at.context.env, at.directory)
        );

        expect(config.models).toMatchObject({
            url: "http://127.0.0.1:9/v1",
            apiKey: "k-secret",
            worker: "claude-opus-5-5",
            assessor: "small-model",
        });
        expect(at.said()).not.toContain("k-secret");
        expect(at.said()).not.toContain("haumea secret set");
    });

    it("leaves the plain commands when the person gives no address, and refuses one that is no URL", async () => {
        const skipped = home("darwin", { typed: [""] });

        expect(await skipped.run("init")).toBe(0);
        expect(skipped.said()).toContain("haumea secret set LITELLM_URL");

        const wrong = home("darwin", { typed: ["not an address"] });

        expect(await wrong.run("init")).toBe(1);
        expect(existsSync(join(wrong.directory, "haumea.json"))).toBe(false);
    });
});

describe("haumea service", () => {
    it("on macOS writes a launchd agent that serves this home and loads it in place of an older one", async () => {
        const at = home("darwin");

        expect(await at.run("service", "install")).toBe(1);
        expect(at.said()).toContain("haumea init");

        await at.run("init");
        expect(await at.run("service", "install")).toBe(0);

        const file = join(
            at.userHome,
            "Library/LaunchAgents/dev.haumea.haumea.plist"
        );

        const text = readFileSync(file, "utf8");

        expect(text).toContain("<string>/opt/haumea/bin/haumea.mjs</string>");
        expect(text).toContain("<string>serve</string>");
        expect(text).toContain(join(at.directory, "haumea.json"));
        // Nobody reads a service's terminal: its log gets every line, not only the banner and the warnings.
        expect(text).toMatch(/<key>HAUMEA_LOG<\/key>\s*<string>info<\/string>/);
        // The secrets stay in the secrets file: the service file names none.
        expect(text).not.toContain("LITELLM");
        expect(at.ran).toEqual([
            "launchctl bootout gui/501/dev.haumea.haumea",
            `launchctl bootstrap gui/501 ${file}`,
        ]);

        expect(await at.run("service", "status")).toBe(0);
        expect(at.said()).toContain("dev.haumea.haumea: running");

        expect(await at.run("service", "uninstall")).toBe(0);
        expect(existsSync(file)).toBe(false);
        expect(existsSync(join(at.directory, "haumea.json"))).toBe(true);
    });

    it("on Linux writes a systemd user unit under the name the person gives, and enables it", async () => {
        const at = home("linux");

        await at.run("init");
        expect(await at.run("service", "install", "--name", "ops")).toBe(0);

        const text = readFileSync(
            join(at.userHome, ".config/systemd/user/ops.service"),
            "utf8"
        );

        expect(text).toContain(
            'ExecStart="/opt/node" "/opt/haumea/bin/haumea.mjs" "serve"'
        );
        expect(text).toContain("Restart=always");
        expect(at.ran).toEqual([
            "systemctl --user daemon-reload",
            "systemctl --user enable ops",
            "systemctl --user restart ops",
        ]);

        expect(await at.run("service", "logs", "--name", "ops")).toBe(0);
        expect(at.ran.at(-1)).toBe(
            "journalctl --user -u ops -n 100 --no-pager"
        );
    });

    it("says so when the system refuses, on another system, and for a name that is no word", async () => {
        const refused = home("linux", { code: 5 });

        await refused.run("init");
        expect(await refused.run("service", "install")).toBe(1);
        expect(refused.said()).toContain("ended with 5");

        const windows = home("win32");

        await windows.run("init");
        expect(await windows.run("service", "install")).toBe(1);
        expect(windows.said()).toContain("container");

        const at = home("darwin");

        expect(await at.run("service", "install", "--name", "../x")).toBe(1);
        expect(await at.run("service", "dance")).toBe(1);
        expect(await at.run("service", "status")).toBe(0);
        expect(await at.run("service", "logs")).toBe(1);
    });

    it("keeps a path with marks of XML or of systemd as one value", () => {
        const spec = {
            name: "haumea",
            command: ["/opt/node", '/home/a "b"/</string><x>%h$HOME'],
            directory: "/home/a",
            env: { HAUMEA_CONFIG: '/home/a/"; ExecStart=evil' },
            log: "/home/a/logs/haumea.log",
        };

        expect(plist(spec)).toContain(
            '<string>/home/a "b"/&lt;/string&gt;&lt;x&gt;%h$HOME</string>'
        );
        expect(unit(spec)).toContain(
            'ExecStart="/opt/node" "/home/a \\"b\\"/</string><x>%%h$$HOME"'
        );
        expect(unit(spec)).toContain(
            'Environment="HAUMEA_CONFIG=/home/a/\\"; ExecStart=evil"'
        );
    });
});
