// What a person reads about each host command: its usage lines, one example and the options it knows. The one
// place that answers `--help`, `-h` and `haumea help <command>`, and that refuses an option no command knows.
import { meant } from "@haumea/core/app/config/explain.ts";
import { Problem } from "./problem.ts";

/** How one command, or one sub-command of a group, is used. */
export interface Usage {
    /** What it does, in one line. */
    readonly summary: string;
    /** Each form of the command line, with a short note after it. */
    readonly forms: ReadonlyArray<readonly [form: string, note: string]>;
    readonly example: string;
    /** The options it knows. An option that takes a value is written with it: `--name <name>`. */
    readonly options?: ReadonlyArray<string>;
    /** The command checks its own options: this table does not refuse any. */
    readonly ownOptions?: true;
    /** More to know, after the example. */
    readonly more?: string;
    /** The sub-commands of a group, by their word. */
    readonly parts?: Readonly<Record<string, Usage>>;
    /** How the main help shows it. Not set: the command is not in the main help. */
    readonly menu?: string;
}

const secret: Usage = {
    menu: "secret set|list|remove",
    summary: "keep the secrets the config names as env:NAME",
    forms: [],
    example: "haumea secret set LITELLM_API_KEY",
    parts: {
        set: {
            summary: "store a secret the config names as env:NAME",
            forms: [
                [
                    "haumea secret set NAME",
                    "type the value, or pipe it in; it is never an argument",
                ],
            ],
            example: "printf '%s' \"$KEY\" | haumea secret set LITELLM_API_KEY",
            more: "A name is letters, digits and `_`, and does not start with a digit: LITELLM_API_KEY.\nTo change a secret, set it again, then start haumea again: a haumea that runs keeps the value it read at its start.",
        },
        list: {
            summary: "list the names the config uses, and which have no value",
            forms: [["haumea secret list", "a value is never printed"]],
            example: "haumea secret list",
        },
        remove: {
            summary: "take a secret out of the secrets file",
            forms: [["haumea secret remove NAME", ""]],
            example: "haumea secret remove CI_SECRET",
        },
    },
};

const mcp: Usage = {
    menu: "mcp add|list|remove",
    summary: "the tool servers",
    forms: [],
    example: "haumea mcp add datadog https://mcp.example.com/mcp",
    parts: {
        add: {
            summary: "add a tool server",
            forms: [
                [
                    "haumea mcp add <name> <url> [--header Name=value]...",
                    "a server reached over HTTP",
                ],
                [
                    "haumea mcp add <name> [--env NAME=value]... -- <command> [args]...",
                    "a server that is a child process",
                ],
            ],
            options: ["--header <Name=value>", "--env <NAME=value>"],
            example:
                "haumea mcp add datadog https://mcp.example.com/mcp --header DD-API-KEY=env:DD_API_KEY",
            more: "A value `env:NAME` reads the secret NAME (`haumea secret set NAME`).",
        },
        list: {
            summary: "list the tool servers",
            forms: [["haumea mcp list", ""]],
            example: "haumea mcp list",
        },
        remove: {
            summary: "remove a tool server",
            forms: [["haumea mcp remove <name>", ""]],
            example: "haumea mcp remove datadog",
        },
    },
};

const source: Usage = {
    menu: "source add|list|set|remove",
    summary: "where requests and events come from",
    forms: [],
    example: "haumea source add webhook ci",
    parts: {
        add: {
            summary:
                "add a Source, with its secrets as env: names and its part of the Policy",
            forms: [
                [
                    "haumea source add <kind> [id]",
                    "the id is the kind when you give none",
                ],
            ],
            example: "haumea source add teams ops",
            more: "An id is lowercase letters, digits and `-`, at most 32, and starts with a letter.",
        },
        list: {
            summary: "list the Sources with their routes",
            forms: [["haumea source list", ""]],
            example: "haumea source list",
        },
        set: {
            summary: "write settings of a Source into the config",
            forms: [
                [
                    "haumea source set <id> key=value [key=value]...",
                    "a nested key has dots: retry.limit=3",
                ],
            ],
            example:
                "haumea source set incidents apiUrl=https://beacon.example",
            more: "A secret is not written into the config: store it with `haumea secret set NAME`, and give `key=env:NAME`.\nThe kind's own settings check the entry; nothing is written when it does not fit.",
        },
        remove: {
            summary: "remove a Source and its part of the Policy",
            forms: [["haumea source remove <id>", ""]],
            example: "haumea source remove ops",
        },
    },
};

const policy: Usage = {
    menu: "policy [allow|disallow|bot|unbot|tool|mode|rule|import|export]",
    summary: "who it obeys and what its tools may do",
    forms: [["haumea policy", "show the Policy in force and where it is"]],
    example: "haumea policy tool 'datadog_get_*' read",
    more: "Before the first start the Policy is in the config file. After it, each change is a new revision in the state, and it holds at once: the file's `policy` is no longer read (`haumea policy import` and `haumea policy export` move a Policy between the two).",
    parts: {
        allow: {
            summary: "let a person ask for work on a Source",
            forms: [["haumea policy allow <source> <id> [name]", ""]],
            example: 'haumea policy allow ops 29:1abc "Oncall lead"',
        },
        disallow: {
            summary: "take a person off the allowed list of a Source",
            forms: [["haumea policy disallow <source> <id>", ""]],
            example: "haumea policy disallow ops 29:1abc",
        },
        bot: {
            summary:
                "admit the events of a machine sender of a Source, such as a webhook's `sender`",
            forms: [["haumea policy bot <source> <id> [name]", ""]],
            example: 'haumea policy bot ci jenkins "The build server"',
            more: "A bot is a sender that is no person. Its events are judged as events: a rule of the Policy says what haumea does with them.",
        },
        unbot: {
            summary: "take a machine sender off the bots list of a Source",
            forms: [["haumea policy unbot <source> <id>", ""]],
            example: "haumea policy unbot ci jenkins",
        },
        tool: {
            summary: "set or remove the rule of the tools a pattern names",
            forms: [
                [
                    "haumea policy tool <pattern> <tier>",
                    "read | auto | confirm | deny",
                ],
                [
                    "haumea policy tool <pattern> --remove",
                    "remove the rule of this pattern",
                ],
            ],
            options: ["--remove"],
            example: "haumea policy tool 'datadog_get_*' read",
            more: "The first rule that matches a tool wins. A `deny` rule goes to the top of the list, every other rule to its end.",
        },
        mode: {
            summary: "say whether haumea starts work by itself",
            forms: [["haumea policy mode <mode>", "off | observe | auto"]],
            example: "haumea policy mode observe",
        },
        rule: {
            summary: "the work rules: what haumea may start without a person",
            forms: [
                ["haumea policy rule list", "the rules, each with its `when`"],
                ["haumea policy rule show <id>", "one rule in full"],
                [
                    "haumea policy rule add <id> [--when <conditions>] [--title <name>] [--instruction <text>] [--tools <globs>] [--disabled]",
                    "a new rule, on unless --disabled",
                ],
                ["haumea policy rule enable <id>", "turn a rule on"],
                ["haumea policy rule disable <id>", "turn it off, and keep it"],
                ["haumea policy rule remove <id>", ""],
                [
                    "haumea policy rule test <source> '<event json>'",
                    "what the gate and each rule decide for one event",
                ],
            ],
            options: [
                "--when <conditions>",
                "--title <name>",
                "--instruction <text>",
                "--tools <globs>",
                "--disabled",
            ],
            example:
                "haumea policy rule add failed-build --when source=ci signal=failing --instruction 'Find why the build failed.'",
            more: '`--when` says which events can match: key=value words (source, row, signal, meta.<key>; a value may be a glob such as ops-*, or a list with commas), or one JSON object. Without it the assessor alone decides.\nA rule starts work only in the mode auto (`haumea policy mode auto`), for an event the gate admits: a machine sender must be on the bots list (`haumea policy bot <source> <id>`).\n`rule test` runs no tool, calls no model and stores nothing. The event\'s fields, all optional: sender, person (true or false), addressed (true or false), row, signal (failing or recovered), meta and text.\n  haumea policy rule test ci \'{"sender": "jenkins", "signal": "failing"}\'',
        },
        import: {
            summary:
                "make the `policy` of the config file the Policy in force, as a new revision",
            forms: [
                ["haumea policy import", "show the difference; change nothing"],
                ["haumea policy import --yes", "save it as a new revision"],
            ],
            options: ["--yes"],
            example: "haumea policy import --yes",
            more: "For a `policy` that was edited in the config file after the first start: haumea reads the file's Policy at its first start only.",
        },
        export: {
            summary: "write the Policy in force back to the config file",
            forms: [["haumea policy export", ""]],
            example: "haumea policy export",
            more: "The Policy in force does not change. The file's `policy` becomes a copy of it, and the note that the file's Policy is not in force ends.",
        },
    },
};

const plugin: Usage = {
    menu: "plugin list|new|test|check|...",
    summary:
        "the plugins of this setup; every sub-command: haumea plugin --help",
    forms: [],
    example: "haumea plugin new pager --tool",
    parts: {
        list: {
            summary: "list the plugins and what each gives",
            forms: [["haumea plugin list [--json]", ""]],
            options: ["--json"],
            example: "haumea plugin list",
        },
        new: {
            summary: "write a starter plugin",
            forms: [
                [
                    "haumea plugin new <name> [--tool] [--hook] [--command] [--source] [--ts]",
                    "a file in plugins/",
                ],
                [
                    "haumea plugin new <name> --service",
                    "a tool with a service of its own: a typed failure, a Layer, a test with a fake Layer",
                ],
                [
                    "haumea plugin new <name> [--service] --package [directory]",
                    "a package of its own",
                ],
            ],
            ownOptions: true,
            example: "haumea plugin new pager --tool",
        },
        test: {
            summary: "run the tests next to the plugin files, or one plugin's",
            forms: [
                [
                    "haumea plugin test [name] [--trace] [-- <node test options>]",
                    "plugins/*.test.mjs, .test.js and .test.ts, with nothing to install; --trace prints the spans of the parts that ran",
                ],
            ],
            options: ["--trace"],
            example: "haumea plugin test pager",
        },
        add: {
            summary:
                "install a plugin package: from npm, from a folder, or from git",
            forms: [
                [
                    "haumea plugin add <package>[@version]",
                    "from an npm registry",
                ],
                [
                    "haumea plugin add <folder>",
                    "a package on this computer, to try it before you publish it",
                ],
                [
                    "haumea plugin add git:<url>[@ref]",
                    "from a git repository, at a branch, a tag or a commit",
                ],
            ],
            example: "haumea plugin add ./haumea-plugin-pager",
            more: "A folder is installed as a copy of its files as they are now (build it first). After a change, `haumea plugin update <name>` installs it again.\n`haumea plugin check` says whether the installed files are still the recorded ones.",
        },
        remove: {
            summary: "remove a plugin",
            forms: [["haumea plugin remove <name>", ""]],
            example: "haumea plugin remove haumea-plugin-pager",
        },
        update: {
            summary:
                "update the installed plugin packages, or one, each from where it came",
            forms: [["haumea plugin update [package[@version]]", ""]],
            example: "haumea plugin update",
        },
        check: {
            summary:
                "load each plugin and say what it adds, or why it does not load",
            forms: [
                [
                    "haumea plugin check [--no-layers]",
                    "each plugin's Layer is built once and closed; --no-layers builds none",
                ],
            ],
            options: ["--no-layers"],
            example: "haumea plugin check",
        },
        trust: {
            summary: "trust the plugins as they are now, or one of them",
            forms: [["haumea plugin trust [name | --list]", ""]],
            options: ["--list"],
            example: "haumea plugin trust --list",
        },
        enable: {
            summary: "load a plugin again",
            forms: [["haumea plugin enable <name>", ""]],
            example: "haumea plugin enable pager",
        },
        disable: {
            summary: "keep a plugin, and do not load it",
            forms: [["haumea plugin disable <name>", ""]],
            example: "haumea plugin disable pager",
        },
        set: {
            summary: "write settings of a plugin into the config",
            forms: [
                [
                    "haumea plugin set <name> key=value [key=value]...",
                    "a nested key has dots: retry.limit=3",
                ],
            ],
            example:
                "haumea plugin set pager url=https://pager.example token=env:PAGER_TOKEN",
            more: "A secret is not written into the config: store it with `haumea secret set NAME`, and give `key=env:NAME`.\nThe plugin's own settings check the entry before it is written; nothing is written when it does not fit.",
        },
        unset: {
            summary: "remove one setting of a plugin from the config",
            forms: [["haumea plugin unset <name> <key>", ""]],
            example: "haumea plugin unset pager retry.limit",
        },
        settings: {
            summary:
                "show the settings of a plugin, and whether the plugin takes them",
            forms: [
                [
                    "haumea plugin settings <name>",
                    "a secret is shown as env:NAME",
                ],
            ],
            example: "haumea plugin settings pager",
        },
        types: {
            summary: "prepare the types an editor needs for a plugin file",
            forms: [["haumea plugin types", ""]],
            example: "haumea plugin types",
        },
    },
};

const NAMED = ["--name <name>"];

const service: Usage = {
    menu: "service install|uninstall|status|logs",
    summary: "run it in the background, from each login on",
    forms: [],
    example: "haumea service install",
    more: "`--name <name>` names the service (haumea when not given), for a second haumea with its own home.",
    parts: {
        install: {
            summary:
                "make haumea a background service of this home, and start it",
            forms: [["haumea service install [--name <name>]", ""]],
            options: NAMED,
            example: "haumea service install",
            more: "The service serves the home of this moment (HAUMEA_HOME). Run `haumea doctor` first.",
        },
        uninstall: {
            summary: "stop the service and remove it",
            forms: [["haumea service uninstall [--name <name>]", ""]],
            options: NAMED,
            example: "haumea service uninstall",
        },
        status: {
            summary: "say whether the service runs",
            forms: [["haumea service status [--name <name>]", ""]],
            options: NAMED,
            example: "haumea service status",
        },
        logs: {
            summary: "show what the service wrote",
            forms: [["haumea service logs [--name <name>]", ""]],
            options: NAMED,
            example: "haumea service logs",
        },
    },
};

const help: Usage = {
    summary: "list the commands, or say how one is used",
    forms: [
        ["haumea help", "the commands of haumea and of its plugins"],
        ["haumea help <command> [sub-command]", "how one command is used"],
        ["haumea <command> --help", "the same"],
    ],
    example: "haumea help policy tool",
};

const versionForms = {
    summary: "print the version",
    forms: [["haumea version", ""]],
    example: "haumea version",
} satisfies Usage;

const version: Usage = { ...versionForms, menu: "version" };

/** The usage of every host command, by its first word, in the order of the main help. */
export const USAGE = {
    init: {
        menu: "init",
        summary:
            "make the home directory and a first config; it asks for the model",
        forms: [
            ["haumea init", "at a terminal it asks for the model endpoint"],
            ["haumea init --force", "start again over a config that is there"],
        ],
        options: ["--force"],
        example: "haumea init",
    },
    secret,
    config: {
        menu: "config set",
        summary: "change values of the config file, such as a port or a model",
        forms: [
            [
                "haumea config set key=value [key=value]...",
                "a key has dots: http.port=3978",
            ],
        ],
        example: "haumea config set http.port=5778 models.worker=gpt-5",
        more: "The whole config is checked before it is written; nothing is written when a value does not fit.\nA secret is not written into the config: store it with `haumea secret set NAME`, and give `key=env:NAME`.\nThe Policy and a plugin's settings have their own commands: `haumea policy`, `haumea plugin set`.",
    },
    mcp,
    source,
    plugin,
    policy,
    tools: {
        menu: "tools [pattern]",
        summary: "the tools the agents could call, with their arguments",
        forms: [
            [
                "haumea tools [pattern] [--json]",
                "every tool, or those a pattern such as 'builds_*' names",
            ],
            [
                "haumea tools <name>",
                "one tool in full, with a line to try it in `haumea ask --offline`",
            ],
        ],
        options: ["--json"],
        example: "haumea tools 'datadog_*'",
        more: "Each tool has its tier under the Policy in force. A tool that no rule names cannot be called: `haumea policy tool <pattern> <tier>`.\nIt connects to every tool server, as `haumea serve` does at its start.",
    },
    doctor: {
        menu: "doctor",
        summary:
            "check the setup, and whether `haumea serve` would start on it",
        forms: [
            [
                "haumea doctor",
                "also asks the model endpoint and looks at the two ports",
            ],
            [
                "haumea doctor --offline",
                "call no URL: not the model endpoint, not a tool server at a URL",
            ],
        ],
        options: ["--offline"],
        example: "haumea doctor",
        more: '`--offline` calls no URL and does not look at the two ports. It still starts each tool server that is a command: a child process of this computer is not the network. A tool server at a URL is shown as "not asked (offline)".',
    },
    schema: {
        menu: "schema",
        summary: "the JSON Schema of the config, for an editor",
        forms: [
            ["haumea schema", "print it"],
            ["haumea schema --write", "put it next to the config"],
        ],
        options: ["--write"],
        example: "haumea schema --write",
    },
    serve: {
        menu: "serve",
        summary: "start it in this terminal",
        forms: [["haumea serve", "it runs until Ctrl-C"]],
        example: "haumea serve",
        more: "It takes no option. The config sets the ports: `http.port` (Sources and /health, 3978) and `http.adminPort` (the dashboard, 3979).",
    },
    dev: {
        menu: "dev",
        summary:
            "serve, and start again when a plugin file or the config changes",
        forms: [["haumea dev", "it runs until Ctrl-C"]],
        example: "haumea dev",
        more: "For writing a plugin: save the file, and haumea serves the new one a moment later.\nBefore each restart it runs `haumea plugin check`. When the new plugins do not load, it prints why and keeps the haumea that runs.\nA restart loses no work: Tickets, Approvals and queues are in the state. A model turn that runs at that moment is cut, and its Ticket goes on after the start.",
    },
    service,
    ask: {
        menu: "ask",
        summary: "talk to it in this terminal, with no Source",
        forms: [
            ["haumea ask", "it ends with an empty line, or Ctrl-D"],
            [
                "haumea ask --offline",
                'no model: type `call <tool> {"argument": "value"}`',
            ],
            [
                "haumea ask --offline --plugin <file>",
                "load one more plugin file, for this run only",
            ],
            [
                "haumea ask --offline --plugin <file> --allow <tool>=<tier>",
                "give the file's tool a tier, for this run only",
            ],
            [
                "haumea ask --offline --logs --trace",
                "show what the plugins' parts log, and their spans at the end",
            ],
        ],
        options: [
            "--offline",
            "--logs",
            "--trace",
            "--plugin <file>",
            "--allow <tool>=<tier>",
        ],
        example:
            "haumea ask --offline --plugin ./pager.mjs --allow 'pager_*=read'",
        more: "The session reads the Policy in force, as `haumea tools` does: the state's newest revision once this home has served, else the config file's. Its first lines say which.\n`haumea tools` shows each tool with its arguments, and `haumea tools <name>` a `call` line to type.\n`--plugin` and `--allow` may be given more than once. The config and the Policy are not changed, so the file and its tiers are gone at the next run.\n`--allow` is offline only, and gives a tier only to a tool of a `--plugin` file that no rule of the Policy names: it never changes a rule that is there, a deny included.",
    },
    backup: {
        menu: "backup [file]",
        summary: "write one archive of this home: config, plugins and state",
        forms: [
            [
                "haumea backup [file]",
                "haumea-backup-<date>.tar.gz in this directory when you name none",
            ],
        ],
        example: "haumea backup /var/backups/haumea-monday.tar.gz",
        more: "Safe while haumea serves: the state is copied by the database itself, never as a live file.\nThe secrets file is not in the archive. Keep the secrets where your team keeps secrets.",
    },
    restore: {
        menu: "restore <file>",
        summary: "bring an archive of `haumea backup` back into this home",
        forms: [
            ["haumea restore <file>", "into an empty home"],
            [
                "haumea restore <file> --force",
                "replace the config, the plugins and the state that are here",
            ],
        ],
        options: ["--force"],
        example: "HAUMEA_HOME=/srv/haumea haumea restore haumea-monday.tar.gz",
        more: "It never restores under a haumea that serves the home: stop that one first.\nThe secrets are not in an archive: store each again with `haumea secret set NAME`.",
    },
    paths: {
        menu: "paths",
        summary: "where the config, the secrets and the plugins are",
        forms: [["haumea paths", ""]],
        example: "haumea paths",
    },
    version,
    "--version": versionForms,
    help,
    "--help": help,
} satisfies Record<string, Usage>;

/** The first words that have a usage here. */
export type Documented = keyof typeof USAGE;

const isDocumented = (name: string): name is Documented =>
    Object.hasOwn(USAGE, name);

const optionName = (option: string): string => option.split(" ")[0] ?? "";

/** The words of a command line that are not options: an option's value is not one of them. */
const plainWords = (
    words: ReadonlyArray<string>,
    valued: ReadonlySet<string>
): ReadonlyArray<string> => {
    const plain: Array<string> = [];

    for (let index = 0; index < words.length; index++) {
        const word = words[index] ?? "";

        if (word === "--") break;

        if (valued.has(word)) index++;
        else if (!word.startsWith("--")) plain.push(word);
    }

    return plain;
};

/** The options of a group's sub-commands that take a value. */
const valuedOf = (usage: Usage): ReadonlySet<string> =>
    new Set(
        Object.values(usage.parts ?? {})
            .flatMap((part) => part.options ?? [])
            .filter((option) => option.includes(" "))
            .map(optionName)
    );

/** The most exact usage a command line names: a sub-command of a group when it names one, or the command. */
export const usageOf = (
    words: ReadonlyArray<string>
):
    | {
          readonly name: string;
          readonly usage: Usage;
          /** A word where a sub-command belongs that is none this table knows. */
          readonly stray: boolean;
      }
    | undefined => {
    const [first = "", ...rest] = words;

    if (!isDocumented(first)) return undefined;

    const usage: Usage = USAGE[first];
    const word = plainWords(rest, valuedOf(usage))[0];
    const part = word === undefined ? undefined : usage.parts?.[word];

    return part === undefined
        ? {
              name: `haumea ${first}`,
              usage,
              stray: word !== undefined && usage.parts !== undefined,
          }
        : { name: `haumea ${first} ${word}`, usage: part, stray: false };
};

const table = (
    rows: ReadonlyArray<readonly [string, string]>
): ReadonlyArray<string> => {
    const width = Math.max(...rows.map(([left]) => left.length));

    return rows.map(([left, right]) =>
        `  ${left.padEnd(width)}   ${right}`.trimEnd()
    );
};

/** The usage text of a command: what it does, its forms, one example. A group also lists its sub-commands. */
export const usageText = (name: string, usage: Usage): string => {
    const parts = Object.values(usage.parts ?? {});
    const forms = [...usage.forms, ...parts.flatMap((part) => part.forms)];

    return [
        `${name}: ${usage.summary}`,
        "",
        "Usage:",
        ...table(forms),
        "",
        "Example:",
        `  ${usage.example}`,
        ...(usage.more === undefined ? [] : ["", usage.more]),
        ...(parts.length === 0
            ? []
            : [
                  "",
                  `Each has its own help: ${name} ${Object.keys(usage.parts ?? {})[0] ?? ""} --help`,
              ]),
    ].join("\n");
};

/** The usage text of a command line that names a host command. Nothing for another first word. */
export const helpFor = (words: ReadonlyArray<string>): string | undefined => {
    const found = usageOf(words);

    return found === undefined ? undefined : usageText(found.name, found.usage);
};

/** `a, b or c`. */
const oneOf = (words: ReadonlyArray<string>): string =>
    words.length < 2
        ? words.join("")
        : `${words.slice(0, -1).join(", ")} or ${words.at(-1) ?? ""}`;

/** ` Did you mean \`haumea serve\`?` for a word that is near a known one, or nothing. */
export const meantText = (
    word: string,
    known: ReadonlyArray<string>,
    before = "haumea "
): string => {
    const close = meant(word, known);

    return close === undefined ? "" : ` Did you mean \`${before}${close}\`?`;
};

/** What is wrong with a command line that fits no form of its command, when the command itself did not say. */
const misfit = (words: ReadonlyArray<string>): string | undefined => {
    const found = usageOf(words);

    if (found === undefined) return undefined;

    const parts = Object.keys(found.usage.parts ?? {});
    const word = plainWords(words.slice(1), valuedOf(found.usage))[0];

    if (parts.length > 0 && found.stray && word !== undefined && word !== "")
        return `\`${found.name}\` has no sub-command \`${word}\`.${meantText(word, parts, `${found.name} `)} Its sub-commands: ${oneOf(parts)}.`;

    if (parts.length > 0 && found.usage.forms.length === 0)
        return `\`${found.name}\` needs a sub-command: ${oneOf(parts)}.`;

    // The words after the command's own: what its forms call the arguments.
    const given = plainWords(words.slice(1), valuedOf(found.usage)).slice(
        found.name.split(" ").length - 2
    );

    const flags = words.filter((each) => each.startsWith("--"));

    return (
        argumentsMisfit(found.name, found.usage.forms, given, flags) ??
        `These words do not fit \`${found.name}\`.`
    );
};

/** One argument of a form: a word to write as it is, a value that must be given, or one that may be. */
interface Argument {
    readonly kind: "word" | "required" | "optional";
    readonly text: string;
}

const ARGUMENT = /\[[^\]]*\](?:\.\.\.)?|'<[^>]*>'|<[^>]*>(?:\[[^\]]*\])?|\S+/g;

/** The arguments of one form, without its options, and whether the last may be given more than once. */
const argumentsOf = (name: string, form: string) => {
    const texts = form.slice(name.length).match(ARGUMENT) ?? [];
    const end = texts.findIndex((text) => text === "--");
    const before = end === -1 ? texts : texts.slice(0, end);

    const own = before.filter(
        (text) => !text.startsWith("--") && !text.startsWith("[--")
    );

    return {
        // An option that the form is not without, such as `--remove`.
        flags: before.filter((text) => text.startsWith("--")),
        // A command after `--` takes any number of words.
        open: end !== -1 || own.at(-1)?.endsWith("...") === true,
        list: own.map((text): Argument => {
            if (text.startsWith("["))
                return { kind: "optional", text: text.replace("...", "") };

            return /^'?<|^[A-Z_]+$/.test(text)
                ? { kind: "required", text: text.replaceAll("'", "") }
                : { kind: "word", text };
        }),
    };
};

const and = (words: ReadonlyArray<string>): string =>
    words.length < 2
        ? words.join("")
        : `${words.slice(0, -1).join(", ")} and ${words.at(-1) ?? ""}`;

/**
 * What is wrong with the arguments of a command line, by the form it is nearest to: the argument that is missing,
 * by its name in the form, or the word that is one too many. Nothing when no form says.
 */
const argumentsMisfit = (
    name: string,
    forms: Usage["forms"],
    given: ReadonlyArray<string>,
    flags: ReadonlyArray<string>
): string | undefined => {
    const fitting = forms
        .filter(([form]) => form.startsWith(name))
        .map(([form, note]) => ({ form, note, ...argumentsOf(name, form) }))
        // A form with a word of its own, such as `list`, is meant only when that word is there.
        .filter(({ list }) =>
            list.every(
                (argument, index) =>
                    argument.kind !== "word" ||
                    given[index] === undefined ||
                    given[index] === argument.text
            )
        )
        .map((entry) => ({
            ...entry,
            missing: [
                ...entry.list
                    .slice(given.length)
                    .filter((argument) => argument.kind !== "optional")
                    .map((argument) => argument.text),
                ...entry.flags.filter((flag) => !flags.includes(flag)),
            ],
        }))
        .toSorted((left, right) => left.missing.length - right.missing.length);

    const [nearest] = fitting;

    if (nearest === undefined) {
        const starts = forms.flatMap(([form]) => {
            const first = argumentsOf(name, form).list[0];

            return first?.kind === "word" ? [first.text] : [];
        });

        return starts.length === 0 || given[0] === undefined
            ? undefined
            : `\`${name}\` has no form that starts with \`${given[0]}\`.${meantText(given[0], starts, `${name} `)} It starts with: ${oneOf(starts)}.`;
    }

    if (nearest.missing.length > 0)
        return `${nearest.missing.length === 1 ? `The ${nearest.missing[0] ?? ""} is` : `The ${and(nearest.missing)} are`} missing: ${nearest.form}${nearest.note === "" ? "" : ` (${nearest.note})`}`;

    const extra = given[nearest.list.length];

    return extra === undefined || nearest.open
        ? undefined
        : `\`${extra}\` is one word too many: ${nearest.form}`;
};

/** A Problem that shows how a command is used, after one line that says what was wrong with the command line. */
export const usageProblem = (
    words: ReadonlyArray<string>,
    wrong: string | undefined = misfit(words)
): Problem =>
    new Problem(
        [...(wrong === undefined ? [] : [wrong, ""]), helpFor(words)].join("\n")
    );

/** Whether a command line asks for help: `--help` or `-h` before a `--`. */
export const asksForHelp = (words: ReadonlyArray<string>): boolean => {
    const end = words.indexOf("--");

    return (end === -1 ? words : words.slice(0, end)).some(
        (word) => word === "--help" || word === "-h"
    );
};

/** Refuse an option the command does not know: a typing mistake must not be ignored. */
export const checkOptions = (words: ReadonlyArray<string>): void => {
    const found = usageOf(words);

    // A sub-command this table does not know is the group's to answer.
    if (found === undefined || found.usage.ownOptions === true || found.stray)
        return;

    // A group without a sub-command answers with its own usage: its options belong to the sub-commands.
    const known = new Set(
        [
            ...(found.usage.options ?? []),
            ...Object.values(found.usage.parts ?? {}).flatMap(
                (part) => part.options ?? []
            ),
        ].map(optionName)
    );

    const end = words.indexOf("--");

    const unknown = (end === -1 ? words.slice(1) : words.slice(1, end)).find(
        (word) => word.startsWith("--") && !known.has(word)
    );

    if (unknown !== undefined)
        throw usageProblem(
            words,
            `Unknown option ${unknown} for \`${found.name}\`.`
        );
};

/** The main help: every command with its line. `home` is the home directory of this run. */
export const mainHelp = (home: string): string =>
    [
        "haumea: an agent that runs all the time for a maintenance team",
        "",
        ...table(
            Object.values<Usage>(USAGE).flatMap(
                (usage): ReadonlyArray<readonly [string, string]> =>
                    usage.menu === undefined
                        ? []
                        : [[`haumea ${usage.menu}`, usage.summary]]
            )
        ),
        "",
        "How one command is used: haumea help <command>, or haumea <command> --help.",
        `The home directory is ${home} (HAUMEA_HOME changes it).`,
    ].join("\n");
