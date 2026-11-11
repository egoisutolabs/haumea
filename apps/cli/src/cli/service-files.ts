// The files that make haumea a background service of the person: a launchd agent (macOS) or a systemd user unit
// (Linux). They are texts only; `service.ts` writes them and tells the system.
import { join } from "node:path";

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
export const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,40}$/;

export const label = (name: string): string => `dev.haumea.${name}`;

export const plistPath = (userHome: string, name: string): string =>
    join(userHome, "Library", "LaunchAgents", `${label(name)}.plist`);

export const unitPath = (userHome: string, name: string): string =>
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
export const oneLine = (value: string): boolean => !/[\r\n]/.test(value);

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
