// `haumea service`: run haumea as a background service of the person, so it starts at login and starts again
// when it stops. macOS uses launchd, Linux uses systemd's user units; elsewhere the container is the way.
import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parse, paths, Problem, type Context } from "./context.ts";
import {
    label,
    oneLine,
    plist,
    plistPath,
    SERVICE_NAME,
    unit,
    unitPath,
    type ServiceSpec,
} from "./service-files.ts";

/** The computer the command runs on, as far as a service needs it. A test gives its own. */
export interface System {
    readonly platform: string;
    readonly userHome: string;
    readonly uid: number;
    /** How this command was started: Node and the `haumea` entry. */
    readonly command: ReadonlyArray<string>;
    /** Run a program of the system. It answers the exit code and what the program printed. */
    readonly run: (
        file: string,
        args: ReadonlyArray<string>
    ) => Promise<{ readonly code: number; readonly text: string }>;
}

const USAGE =
    "Usage: haumea service install | uninstall | status | logs  [--name <name>]";

/** How many lines `haumea service logs` shows. */
const LOG_LINES = 100;

const systemOf = (context: Context): System => {
    if (context.system === undefined)
        throw new Problem("This command needs a computer to run on.");

    return context.system;
};

/** What the service of this context runs. The config is named by its full path, so the start directory is free. */
export const specOf = (context: Context, name: string): ServiceSpec => {
    const { config, directory } = paths(context);

    if (!existsSync(config))
        throw new Problem(`No config at ${config}. Run \`haumea init\` first.`);

    const spec = {
        name,
        command: [...systemOf(context).command, "serve"],
        directory,
        env: {
            HAUMEA_CONFIG: config,
            PATH: context.env["PATH"] ?? "/usr/local/bin:/usr/bin:/bin",
        },
        log: join(directory, "logs", `${name}.log`),
    };

    const values = [...spec.command, directory, ...Object.values(spec.env)];

    if (!values.every(oneLine))
        throw new Problem("A path of this setup has a line break in it.");

    return spec;
};

/** Run a program and say what it printed. A code other than 0 is a Problem, unless `lenient`. */
const tell = async (
    context: Context,
    file: string,
    args: ReadonlyArray<string>,
    lenient = false
): Promise<number> => {
    const { code, text } = await systemOf(context).run(file, args);

    if (text.trim() !== "") context.say(text.trimEnd());

    if (code !== 0 && !lenient)
        throw new Problem(`\`${file} ${args.join(" ")}\` ended with ${code}.`);

    return code;
};

const write = (path: string, text: string): void => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { mode: 0o644 });
};

/** The service on macOS: a launchd agent of the person. */
const launchd = (context: Context, name: string) => {
    const system = systemOf(context);
    const file = plistPath(system.userHome, name);
    const domain = `gui/${system.uid}`;
    const target = `${domain}/${label(name)}`;

    return {
        install: async () => {
            const spec = specOf(context, name);

            mkdirSync(dirname(spec.log), { recursive: true, mode: 0o700 });
            write(file, plist(spec));
            // A service that is there already is taken out first, so a new path or a new Node holds.
            await tell(context, "launchctl", ["bootout", target], true);
            await tell(context, "launchctl", ["bootstrap", domain, file]);
            context.say(
                `haumea runs as ${label(name)}. Its output: ${spec.log}`
            );
        },
        uninstall: async () => {
            await tell(context, "launchctl", ["bootout", target], true);
            rmSync(file, { force: true });
            context.say(`Removed ${label(name)}. The home directory stays.`);
        },
        status: async () => {
            const { code, text } = await system.run("launchctl", [
                "print",
                target,
            ]);

            const state = /^\s*state = (.+)$/m.exec(text)?.[1];

            context.say(
                code === 0
                    ? `${label(name)}: ${state ?? "loaded"}`
                    : `${label(name)} is not installed.`
            );
        },
        logs: async () => {
            const log = join(paths(context).directory, "logs", `${name}.log`);

            if (!existsSync(log)) throw new Problem(`No output yet at ${log}.`);

            context.say(
                readFileSync(log, "utf8")
                    .trimEnd()
                    .split("\n")
                    .slice(-LOG_LINES)
                    .join("\n")
            );
        },
    };
};

/** The service on Linux: a systemd unit of the person. */
const systemd = (context: Context, name: string) => {
    const file = unitPath(systemOf(context).userHome, name);
    const user = (...args: ReadonlyArray<string>) => ["--user", ...args];

    return {
        install: async () => {
            write(file, unit(specOf(context, name)));
            await tell(context, "systemctl", user("daemon-reload"));
            await tell(context, "systemctl", user("enable", name));
            await tell(context, "systemctl", user("restart", name));
            context.say(
                `haumea runs as the user unit ${name}. To keep it running after you log out: loginctl enable-linger`
            );
        },
        uninstall: async () => {
            await tell(
                context,
                "systemctl",
                user("disable", "--now", name),
                true
            );
            rmSync(file, { force: true });
            await tell(context, "systemctl", user("daemon-reload"), true);
            context.say(`Removed the unit ${name}. The home directory stays.`);
        },
        status: async () => {
            await tell(
                context,
                "systemctl",
                user("status", name, "--no-pager"),
                true
            );
        },
        logs: async () => {
            await tell(context, "journalctl", [
                ...user("-u", name),
                "-n",
                String(LOG_LINES),
                "--no-pager",
            ]);
        },
    };
};

export const service = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const { options, rest } = parse(words);
    const name = options.get("name")?.[0] ?? "haumea";
    const action = rest[0];

    if (!SERVICE_NAME.test(name))
        throw new Problem(
            "A service name is lowercase letters, digits and `-`."
        );

    if (
        action !== "install" &&
        action !== "uninstall" &&
        action !== "status" &&
        action !== "logs"
    )
        throw new Problem(USAGE);

    const { platform } = systemOf(context);

    if (platform !== "darwin" && platform !== "linux")
        throw new Problem(
            "haumea service works on macOS and Linux. Elsewhere, run the container (see the README)."
        );

    const manager =
        platform === "darwin" ? launchd(context, name) : systemd(context, name);

    await manager[action]();
};
