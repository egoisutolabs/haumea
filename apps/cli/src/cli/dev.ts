// `haumea dev`: `haumea serve` for a person who writes a plugin. It watches the home's `plugins/` and the config,
// and starts haumea again when one changes. The new plugins are checked first (`haumea plugin check`): when they
// do not load, the haumea that runs is kept and the reason is printed. The state is durable, so a restart loses
// no work; a model turn that was running is cut, and its Ticket goes on after the start.
import { spawn } from "node:child_process";
import { mkdirSync, watch } from "node:fs";
import { basename, dirname, join } from "node:path";
import { paths, Problem, setupOf, type Context } from "./context.ts";
import { usageProblem } from "./usage.ts";

/** A haumea that serves, as the loop holds it. */
export interface Served {
    /** Ask it to stop, and wait until it has. */
    readonly stop: () => Promise<void>;
    /** Resolves with its exit code when it ends by itself or is stopped. */
    readonly ended: Promise<number>;
}

/** What the loop needs from the computer. A test gives its own. */
export interface DevParts {
    readonly serve: () => Served;
    /** Run `haumea plugin check`: whether the plugins load, and what it printed. */
    readonly check: () => Promise<{
        readonly ok: boolean;
        readonly text: string;
    }>;
    /** Call `changed` with what changed, each time a watched file does. Answers how to stop watching. */
    readonly watch: (changed: (what: string) => void) => () => void;
    readonly say: (text: string) => void;
    /** How long to wait after a change for more changes, in milliseconds. An editor writes a file in steps. */
    readonly settleMs?: number;
}

/** The loop of `haumea dev`: what to call when it should end, and when it has ended. */
export interface DevLoop {
    readonly stop: () => Promise<void>;
    readonly done: Promise<void>;
}

/**
 * Serve, and serve again after each change whose plugins load. One restart runs at a time: changes that arrive
 * during a restart lead to one more.
 */
export const devLoop = (parts: DevParts): DevLoop => {
    let served: Served | undefined;
    let timer: NodeJS.Timeout | undefined;
    let busy = false;
    let again: string | undefined;
    let stopping = false;
    let finish: () => void = () => undefined;

    const done = new Promise<void>((resolve) => {
        finish = resolve;
    });

    const start = (): void => {
        const mine = parts.serve();

        served = mine;
        void mine.ended.then((code) => {
            // An end that the loop did not ask for: a start that failed, or a crash.
            if (served === mine && !stopping && !busy) {
                served = undefined;
                parts.say(
                    `haumea serve ended (exit code ${code}). Waiting: it starts again when a plugin file or the config changes.`
                );
            }
        });
    };

    const restart = async (what: string): Promise<void> => {
        if (busy) {
            again = what;

            return;
        }

        busy = true;
        parts.say(`${what} changed: restarting`);

        const checked = await parts.check();

        if (stopping) return;

        if (checked.ok) {
            const old = served;

            served = undefined;
            await old?.stop();

            if (!stopping) start();
        } else
            parts.say(
                [
                    checked.text.trimEnd(),
                    served === undefined
                        ? "The plugins do not load, so haumea is not started. Repair the file and save it again."
                        : "The plugins do not load, so the haumea that runs is kept as it was. Repair the file and save it again.",
                ].join("\n")
            );

        busy = false;

        const next = again;

        again = undefined;

        if (next !== undefined) await restart(next);
    };

    const unwatch = parts.watch((what) => {
        if (stopping) return;

        clearTimeout(timer);
        timer = setTimeout(() => void restart(what), parts.settleMs ?? 300);
    });

    start();

    return {
        done,
        stop: async () => {
            stopping = true;
            clearTimeout(timer);
            unwatch();
            await served?.stop();
            finish();
        },
    };
};

/** How long a haumea has to stop after it is asked, before it is ended hard. */
const STOP_MS = 15_000;

/**
 * `haumea <words>` as a child process, in the context's environment: the same Node, options and entry that this
 * process was started with (`System.self`), so a child never runs other code than the `haumea dev` that started it.
 */
const child = (context: Context, words: ReadonlyArray<string>) => {
    if (context.system === undefined)
        throw new Problem("This command needs a computer to run haumea on.");

    const [program = process.execPath, ...first] =
        context.system.self ?? context.system.command;

    return spawn(program, [...first, ...words], {
        cwd: context.cwd,
        env: { ...context.env },
        stdio: words[0] === "serve" ? "inherit" : "pipe",
    });
};

const serveChild = (context: Context): Served => {
    const running = child(context, ["serve"]);

    const ended = new Promise<number>((resolve) => {
        running.once("exit", (code) => resolve(code ?? 0));
        running.once("error", () => resolve(1));
    });

    return {
        ended,
        stop: async () => {
            running.kill("SIGINT");
            const hard = setTimeout(() => running.kill("SIGKILL"), STOP_MS);

            await ended;
            clearTimeout(hard);
        },
    };
};

const checkChild = (context: Context) =>
    new Promise<{ readonly ok: boolean; readonly text: string }>((resolve) => {
        const running = child(context, ["plugin", "check"]);
        let text = "";

        running.stdout?.on("data", (chunk) => (text += String(chunk)));
        running.stderr?.on("data", (chunk) => (text += String(chunk)));
        running.once("exit", (code) => resolve({ ok: code === 0, text }));
        running.once("error", (error) =>
            resolve({ ok: false, text: error.message })
        );
    });

/** A test file next to a plugin is not loaded, so a change of it restarts nothing. */
const loaded = (file: string): boolean => !/\.test\.[cm]?[jt]s$/.test(file);

/** Watch the home's `plugins/` directory and the config file. */
const watchHome =
    (context: Context) =>
    (changed: (what: string) => void): (() => void) => {
        const { config, directory } = paths(context);
        const plugins = join(directory, "plugins");

        mkdirSync(plugins, { recursive: true });

        const watchers = [
            watch(plugins, { recursive: true }, (_event, file) => {
                if (file !== null && loaded(file)) changed("plugins");
            }),
            // The directory, not the file: an editor that saves by rename gives the file a new inode.
            watch(dirname(config), (_event, file) => {
                if (file === basename(config)) changed("the config");
            }),
        ];

        return () => watchers.forEach((watcher) => watcher.close());
    };

/** Serve this home, and start again when its plugins or its config change. */
export const dev = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    if (words.length > 0) throw usageProblem(["dev", ...words]);

    // No config is a Problem here, before anything is watched or started.
    setupOf(context);

    const { directory } = paths(context);

    context.say(
        `haumea dev: it serves this home and starts again when a file under ${join(directory, "plugins")} or the config changes. Stop with Ctrl-C.`
    );

    const loop = devLoop({
        serve: () => serveChild(context),
        check: () => checkChild(context),
        watch: watchHome(context),
        say: context.say,
    });

    // Ctrl-C reaches the haumea that runs too: wait for it, so that its last line is printed before this one ends.
    process.once("SIGINT", () => void loop.stop());
    process.once("SIGTERM", () => void loop.stop());

    await loop.done;
};
