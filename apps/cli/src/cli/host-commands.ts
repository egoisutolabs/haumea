// The first words that are commands of haumea itself. A plugin's command cannot take one of them, wherever the
// plugins are loaded: for the command line, for `haumea serve`, and for `haumea doctor`.
export const HOST_COMMANDS = [
    "init",
    "secret",
    "config",
    "mcp",
    "source",
    "policy",
    "tools",
    "plugin",
    "doctor",
    "service",
    "schema",
    "serve",
    "dev",
    "ask",
    "backup",
    "restore",
    "version",
    "--version",
    "paths",
    "help",
    "--help",
] as const;

export type HostCommand = (typeof HOST_COMMANDS)[number];

/** The same words as a set, for the plugin loader. */
export const RESERVED: ReadonlySet<string> = new Set(HOST_COMMANDS);
