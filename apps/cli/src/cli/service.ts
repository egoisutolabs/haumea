// `haumea service`: run haumea as a background service of the person, so it starts at login and starts again
// when it stops. macOS uses a launchd agent, Linux a systemd user unit; elsewhere the container is the way.
import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join, dirname } from "node:path";
import { paths, Problem, type Context, parse } from "./context.ts";
import { usageProblem } from "./usage.ts";

/** What the service runs, and where. Every value is a path or a word of the person's own setup. */
export interface ServiceSpec {
    /** The service's name: `haumea`, or the name a person gave for a second home. */
    readonly name: string;
    /** The command and its arguments: Node, the `haumea` entry, `serve`. */
    readonly command: ReadonlyArray<string>;
    /** The directory of the config: the service starts there. */
    readonly directory: string;
    /** The environment of the service. The secrets are not in it: `haumea serve` reads the secrets file. */
    readonly env: Readonly<Record<string, string>>;
    /** Where launchd writes what haumea prints. systemd keeps it in the journal. */
    readonly log: string;
}

/** A service name is a word: it becomes part of a file name and of a launchd label. */
const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

export const label = (name: string): string => `dev.haumea.${name}`;

const plistPath = (userHome: string, name: string): string =>
    join(userHome, "Library", "LaunchAgents", `${label(name)}.plist`);

const unitPath = (userHome: string, name: string): string =>
    join(userHome, ".config", "systemd", "user", `${name}.service`);

const xml = (text: string): string =>
    text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;");

const text = (value: string): string => `<string>${xml(value)}</string>`;

/** The launchd agent: started at login, started again when it stops. */
export const plist = (spec: ServiceSpec): string =>
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    ${text(label(spec.name))}
    <key>ProgramArguments</key>
    <array>
${spec.command.map((word) => `        ${text(word)}`).join("\n")}
    </array>
    <key>WorkingDirectory</key>
    ${text(spec.directory)}
    <key>EnvironmentVariables</key>
    <dict>
${Object.entries(spec.env)
    .map(
        ([name, value]) =>
            `        <key>${xml(name)}</key>\n        ${text(value)}`
    )
    .join("\n")}
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>10</integer>
    <key>StandardOutPath</key>
    ${text(spec.log)}
    <key>StandardErrorPath</key>
    ${text(spec.log)}
</dict>
</plist>
`;

/** One word of a systemd line, in quotes. `%` and `$` are systemd's own marks, so each is doubled. */
const word = (value: string): string =>
    `"${value
        .replaceAll("\\", "\\\\")
        .replaceAll('"', '\\"')
        .replaceAll("%", "%%")
        .replaceAll("$", "$$$$")}"`;

/** A value that is one line. A path with a line break cannot be written into a unit. */
const oneLine = (value: string): boolean => !/[\r\n]/.test(value);

/** The systemd user unit: started at login, started again when it fails. */
export const unit = (spec: ServiceSpec): string =>
    `[Unit]
Description=haumea (${spec.name})
After=network-online.target

[Service]
ExecStart=${spec.command.map(word).join(" ")}
WorkingDirectory=${spec.directory.replaceAll("%", "%%")}
${Object.entries(spec.env)
    .map(([name, value]) => `Environment=${word(`${name}=${value}`)}`)
    .join("\n")}
Restart=always
RestartSec=10

[Install]
WantedBy=default.target
`;

/** How many lines `haumea service logs` shows. */
const LOG_LINES = 100;

/** Build the service actions for this context and its selected service name. */
const serviceManager = (
    context: Context,
    name: string,
    platform: string,
    host: {
        readonly system: () => System;
        readonly spec: () => ServiceSpec;
        readonly tell: (
            context: Context,
            file: string,
            args: ReadonlyArray<string>,
            lenient?: boolean
        ) => Promise<number>;
        readonly write: (path: string, text: string) => void;
    }
) => {
    const { tell, write } = host;

    /** The service on macOS: a launchd agent of the person. */
    const launchd = () => {
        const system = host.system();
        const file = plistPath(system.userHome, name);
        const domain = `gui/${system.uid}`;
        const target = `${domain}/${label(name)}`;

        return {
            install: async () => {
                const spec = host.spec();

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
                context.say(
                    `Removed ${label(name)}. The home directory stays.`
                );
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
                const log = join(
                    paths(context).directory,
                    "logs",
                    `${name}.log`
                );

                if (!existsSync(log))
                    throw new Problem(`No output yet at ${log}.`);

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
    const systemd = () => {
        const file = unitPath(host.system().userHome, name);
        const user = (...args: ReadonlyArray<string>) => ["--user", ...args];

        return {
            install: async () => {
                write(file, unit(host.spec()));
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
                context.say(
                    `Removed the unit ${name}. The home directory stays.`
                );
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

    return platform === "darwin" ? launchd() : systemd();
};

/** The computer the command runs on, as far as a service needs it. A test gives its own. */
export interface System {
    readonly platform: string;
    readonly userHome: string;
    readonly uid: number;
    /** The `haumea` of this installation: Node and the entry of the package. A service starts this. */
    readonly command: ReadonlyArray<string>;
    /**
     * How this very process was started: Node, its own options and the entry it ran. `haumea dev` starts this
     * again, so that its children run the same code as the command a person typed. Without it, `command`.
     */
    readonly self?: ReadonlyArray<string>;
    /** Run a program of the system. It answers the exit code and what the program printed. */
    readonly run: (
        file: string,
        args: ReadonlyArray<string>
    ) => Promise<{ readonly code: number; readonly text: string }>;
}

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
            // Nobody reads a service's terminal: its log gets every line, not only the warnings (`serve/log.ts`).
            HAUMEA_LOG: "info",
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

/** Run the requested action of the named background service. */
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
        throw usageProblem(["service", action ?? ""]);

    const { platform } = systemOf(context);

    if (platform !== "darwin" && platform !== "linux")
        throw new Problem(
            "haumea service works on macOS and Linux. Elsewhere, run the container (see the README)."
        );

    const manager = serviceManager(context, name, platform, {
        system: () => systemOf(context),
        spec: () => specOf(context, name),
        tell,
        write,
    });

    await manager[action]();
};
