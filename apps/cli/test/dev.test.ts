// `haumea dev`: serve, and serve again after a change of the plugins or the config. The new plugins are checked
// first, and the haumea that runs is kept when they do not load.
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { devLoop, type Served } from "../src/cli/dev.ts";
import { command } from "../src/cli/main.ts";
import { startedBy, thisComputer } from "../src/cli/system.ts";
import { home } from "./operator/home.ts";

/** The parts of the loop as a test holds them: each haumea that was started, and a way to say "a file changed". */
const parts = (
    checks: ReadonlyArray<{ ok: boolean; text: string }>,
    /** How long one check takes, in milliseconds. */
    checkMs = 0
) => {
    const said: Array<string> = [];

    const started: Array<{ stopped: boolean; end: (code: number) => void }> =
        [];

    const results = [...checks];
    let changed: (what: string) => void = () => undefined;

    const serve = (): Served => {
        let end: (code: number) => void = () => undefined;

        const ended = new Promise<number>((resolve) => {
            end = resolve;
        });

        const one = { stopped: false, end };

        started.push(one);

        return {
            ended,
            stop: async () => {
                one.stopped = true;
                end(0);
            },
        };
    };

    const check = vi.fn(async () => {
        if (checkMs > 0)
            await new Promise((resolve) => setTimeout(resolve, checkMs));

        return results.shift() ?? { ok: true, text: "" };
    });

    return {
        said,
        started,
        check,
        change: (what: string) => changed(what),
        loop: devLoop({
            serve,
            check,
            watch: (onChange) => {
                changed = onChange;

                return () => undefined;
            },
            say: (text) => void said.push(text),
            settleMs: 5,
        }),
    };
};

const settled = () => new Promise((resolve) => setTimeout(resolve, 40));

it("starts haumea again after a change, one time for several changes in a row", async () => {
    const at = parts([{ ok: true, text: "ok" }]);

    expect(at.started).toHaveLength(1);
    at.change("plugins");
    at.change("plugins");
    at.change("plugins");
    await settled();

    expect(at.said).toEqual(["plugins changed: restarting"]);
    expect(at.check).toHaveBeenCalledTimes(1);
    expect(at.started).toHaveLength(2);
    expect(at.started[0]?.stopped).toBe(true);
    expect(at.started[1]?.stopped).toBe(false);
    await at.loop.stop();
    expect(at.started[1]?.stopped).toBe(true);
});

it("keeps the haumea that runs when the new plugins do not load, and prints why", async () => {
    const at = parts([
        {
            ok: false,
            text: "failed pager.mjs: it has a syntax error at line 3\n",
        },
        { ok: true, text: "ok" },
    ]);

    at.change("plugins");
    await settled();

    expect(at.started).toHaveLength(1);
    expect(at.started[0]?.stopped).toBe(false);
    expect(at.said.join("\n")).toBe(
        [
            "plugins changed: restarting",
            "failed pager.mjs: it has a syntax error at line 3",
            "The plugins do not load, so the haumea that runs is kept as it was. Repair the file and save it again.",
        ].join("\n")
    );

    // The repaired file loads: now it restarts.
    at.change("plugins");
    await settled();
    expect(at.started).toHaveLength(2);
    expect(at.started[0]?.stopped).toBe(true);
    await at.loop.stop();
});

it("says when haumea ended by itself, and starts it again at the next change", async () => {
    const at = parts([{ ok: true, text: "ok" }]);

    at.started[0]?.end(1);
    await settled();
    expect(at.said).toEqual([
        "haumea serve ended (exit code 1). Waiting: it starts again when a plugin file or the config changes.",
    ]);
    at.change("the config");
    await settled();
    expect(at.said.at(-1)).toBe("the config changed: restarting");
    expect(at.started).toHaveLength(2);
    await at.loop.stop();
});

it("says that haumea is not started when it ended by itself and the plugins still do not load", async () => {
    const at = parts([
        { ok: false, text: "failed pager.mjs: it does not load\n" },
        { ok: true, text: "ok" },
    ]);

    at.started[0]?.end(1);
    await settled();
    at.change("plugins");
    await settled();
    expect(at.started).toHaveLength(1);
    expect(at.said.at(-1)).toBe(
        "failed pager.mjs: it does not load\nThe plugins do not load, so haumea is not started. Repair the file and save it again."
    );

    // The repaired file loads: haumea is started.
    at.change("plugins");
    await settled();
    expect(at.started).toHaveLength(2);
    expect(at.started[1]?.stopped).toBe(false);
    await at.loop.stop();
});

it("restarts one more time for a change that arrives while a restart runs", async () => {
    const at = parts([], 40);

    at.change("plugins");
    // The first check runs now; this change waits for it.
    await new Promise((resolve) => setTimeout(resolve, 20));
    at.change("the config");
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(at.said).toEqual([
        "plugins changed: restarting",
        "the config changed: restarting",
    ]);
    expect(at.check).toHaveBeenCalledTimes(2);
    // Never two at a time: each one before is stopped.
    expect(at.started.map((one) => one.stopped)).toEqual([true, true, false]);
    await at.loop.stop();
});

it("starts nothing after it is stopped: not for a check that was running, not for a later change", async () => {
    const at = parts([], 40);

    at.change("plugins");
    await new Promise((resolve) => setTimeout(resolve, 20));
    await at.loop.stop();
    await at.loop.done;
    at.change("plugins");
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(at.started).toHaveLength(1);
    expect(at.started[0]?.stopped).toBe(true);
    expect(at.check).toHaveBeenCalledTimes(1);
});

/** A program in place of `haumea`: `serve` runs until it is stopped, `plugin check` fails while `broken.mjs` is there. */
const HAUMEA = `import { appendFileSync, existsSync } from "node:fs";
import { join } from "node:path";
const log = (line) => appendFileSync(process.env.DEV_LOG, line + "\\n");
if (process.argv[2] === "serve") {
    log("serve");
    process.on("SIGINT", () => { log("stopped"); process.exit(0); });
    setInterval(() => undefined, 1000);
} else {
    const broken = existsSync(join(process.env.HAUMEA_HOME, "plugins", "broken.mjs"));
    console.log(broken ? "failed broken.mjs: it does not load" : "ok");
    process.exit(broken ? 1 : 0);
}
`;

it("serves the home, starts again when a plugin file changes, keeps the haumea that runs when the plugins do not load, and stops with it", async () => {
    const at = home();
    const log = join(at.directory, "dev.log");
    const program = join(at.directory, "haumea-stand-in.mjs");
    const plugins = join(at.directory, "plugins");

    const signals = ["SIGINT", "SIGTERM"] as const;
    const before = signals.map((signal) => process.listeners(signal));

    // What `dev` listens for is taken away again, so that the end of this test process is as it was.
    onTestFinished(() =>
        signals.forEach((signal, index) =>
            process
                .listeners(signal)
                .filter((listener) => !before[index]?.includes(listener))
                .forEach((listener) => process.removeListener(signal, listener))
        )
    );

    await at.run("init");
    at.clear();
    mkdirSync(plugins, { recursive: true });
    writeFileSync(program, HAUMEA);
    appendFileSync(log, "");

    const lines = () => readFileSync(log, "utf8").trim().split("\n");

    const ended = command(
        {
            ...at.context,
            env: { ...at.context.env, DEV_LOG: log },
            system: { ...thisComputer(), self: [process.execPath, program] },
        },
        ["dev"]
    );

    await vi.waitFor(() => expect(lines()).toEqual(["serve"]), 10_000);
    expect(at.said()).toContain(
        `haumea dev: it serves this home and starts again when a file under ${plugins} or the config changes. Stop with Ctrl-C.`
    );

    writeFileSync(join(plugins, "pager.mjs"), "export default 1;");
    await vi.waitFor(
        () => expect(lines()).toEqual(["serve", "stopped", "serve"]),
        10_000
    );
    expect(at.said()).toContain("plugins changed: restarting");

    writeFileSync(join(plugins, "broken.mjs"), "export default 2;");
    await vi.waitFor(
        () =>
            expect(at.said()).toContain(
                "failed broken.mjs: it does not load\nThe plugins do not load, so the haumea that runs is kept as it was."
            ),
        10_000
    );
    expect(lines()).toEqual(["serve", "stopped", "serve"]);

    // The plugins load again, and the config changes: one more start.
    rmSync(join(plugins, "broken.mjs"));
    await vi.waitFor(() => expect(lines()).toHaveLength(5), 10_000);
    at.clear();
    at.edit((config) => ({ ...config, http: { port: 4100 } }));
    await vi.waitFor(
        () => expect(at.said()).toContain("the config changed: restarting"),
        10_000
    );
    await vi.waitFor(() => expect(lines()).toHaveLength(7), 10_000);

    // Ctrl-C: it waits for the haumea that runs.
    process.emit("SIGINT");
    expect(await ended).toBe(0);
    expect(lines().at(-1)).toBe("stopped");
    expect(existsSync(log)).toBe(true);
}, 60_000);

/**
 * An entry that is not the package's `bin/haumea.mjs`: `dev` runs the command of this checkout's sources, and any
 * other word is written down with the entry that ran it.
 */
const entryOf = (main: string) => `import { appendFileSync } from "node:fs";
if (process.argv[2] === "dev") await (await import(${JSON.stringify(main)})).start();
else {
    appendFileSync(process.env.DEV_LOG, process.argv.slice(1).join(" ") + "\\n");
    if (process.argv[2] === "serve") {
        process.on("SIGINT", () => process.exit(0));
        setInterval(() => undefined, 1000);
    }
}
`;

it("starts the entry this process came from, not the package's own, so a stale build never serves", async () => {
    const at = home();
    const log = join(at.directory, "dev.log");
    const entry = join(at.directory, "my-entry.mjs");

    await at.run("init");
    writeFileSync(
        entry,
        entryOf(new URL("../src/cli/main.ts", import.meta.url).href)
    );
    appendFileSync(log, "");

    const loader = new URL("./runtime-source-loader.mjs", import.meta.url);

    const running = spawn(
        process.execPath,
        ["--import", loader.href, entry, "dev"],
        {
            cwd: at.directory,
            env: { ...at.context.env, DEV_LOG: log },
            stdio: "ignore",
        }
    );

    onTestFinished(() => void running.kill("SIGKILL"));

    // The child is this entry with `serve`: the same file, and the same options of Node before it.
    await vi.waitFor(
        () => expect(readFileSync(log, "utf8")).toBe(`${entry} serve\n`),
        20_000
    );

    expect(
        startedBy({
            execPath: "/usr/bin/node",
            execArgv: ["--import", "loader.mjs"],
            argv: ["/usr/bin/node", "/checkout/src/entry.ts", "dev"],
        })
    ).toEqual([
        "/usr/bin/node",
        "--import",
        "loader.mjs",
        "/checkout/src/entry.ts",
    ]);
}, 40_000);

it("needs a config, and says so before it starts anything", async () => {
    const at = home();

    expect(await at.run("dev")).toBe(1);
    expect(at.said()).toBe(
        `No config at ${at.file}. Run \`haumea init\` first.`
    );
});

it("says in its help that a restart cuts a running model turn and that the Ticket goes on", async () => {
    const at = home();

    expect(await at.run("dev", "--help")).toBe(0);
    expect(at.said()).toContain(
        "A model turn that runs at that moment is cut, and its Ticket goes on after the start."
    );
    expect(at.said()).toContain(
        "When the new plugins do not load, it prints why and keeps the haumea that runs."
    );
    at.clear();
    expect(await at.run("dev", "now")).toBe(1);
    expect(at.said()).toContain("`now` is one word too many: haumea dev");
});
