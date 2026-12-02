// The `haumea` command: set a team's haumea up in its home directory, check it, and serve it. Here are the table
// of the host commands, the version and paths they print, and the one place a command's mistake becomes a message.
import { dirname, join } from "node:path";
import {
    configMistakes,
    mistakesText,
    modelUrlProblem,
    readConfig,
} from "@haumea/core/app/config.ts";
import { configPath, homeDir } from "@haumea/core/app/home.ts";
import { Effect, Predicate, Schema } from "effect";
import { version } from "../package.ts";
import { type Context, Problem, statePathOf } from "./context.ts";
import { backupCommand, restoreCommand } from "./backup.ts";
import { mistakesNote, readsPart } from "./config-note.ts";
import { dev } from "./dev.ts";
import { doctor } from "./doctor.ts";
import { RESERVED, HOST_COMMANDS, type HostCommand } from "./host-commands.ts";
import { init } from "./init.ts";
import { mcp } from "./mcp.ts";
import { plugin } from "./plugin.ts";
import { pluginHelp, pluginCommand } from "./plugin/load.ts";
import { policy } from "./policy.ts";
import { schema } from "./schema.ts";
import { secret } from "./secret.ts";
import { service } from "./service.ts";
import { readSetup, withStoredSecrets } from "./setup-file.ts";
import { config } from "./config-set.ts";
import { source } from "./source.ts";
import { checkSourceSettings, knownOf } from "./source/kinds.ts";
import { thisComputer } from "./system.ts";
import { tools } from "./tools.ts";
import { lineReader, secretReader } from "./terminal.ts";
import {
    asksForHelp,
    checkOptions,
    helpFor,
    mainHelp,
    meantText,
} from "./usage.ts";

type Command = (context: Context, rest: ReadonlyArray<string>) => Promise<void>;

/** Print the locations used by this setup. */
const showPaths: Command = (context) => {
    const config = configPath(context.env, context.cwd);
    const directory = dirname(config);

    context.say(
        [
            `home     ${homeDir(context.env)}`,
            `config   ${config}`,
            `schema   ${join(directory, "haumea.schema.json")}`,
            `secrets  ${join(directory, ".env")}`,
            `plugins  ${join(directory, "plugins")}`,
            `state    ${statePathOf(context)}`,
            `logs     ${join(homeDir(context.env), "logs")} (of \`haumea service\`)`,
        ].join("\n")
    );

    return Promise.resolve();
};

/** A command that only says a text. */
const says =
    (text: () => string): Command =>
    (context) => {
        context.say(text());

        return Promise.resolve();
    };

/** Print the installed version. */
const showVersion = says(version);

/** Print how one command is used, or the main help with the commands of the plugins. */
const showHelp: Command = async (context, words) => {
    const one = words.length === 0 ? undefined : helpFor(words);

    if (one !== undefined) return context.say(one);

    if (words.length > 0)
        throw new Problem(
            `No command \`haumea ${words[0]}\`. \`haumea help\` lists the commands.`
        );

    context.say(mainHelp(homeDir(context.env)));
    await pluginHelp(context, RESERVED);
};

/**
 * Start a long-running part with the config and the secrets of the home directory in its environment. A config
 * that is not valid is a Problem here, before the part starts. `builtIn` names the Sources the part runs itself.
 */
const run = async (
    context: Context,
    part: () => Promise<object>,
    builtIn: ReadonlyArray<string>,
    // What the check reads the config with. Offline, the model endpoint and its key need no value.
    forCheck: (env: Context["env"]) => Promise<Context["env"]> = (env) =>
        Promise.resolve(env),
    /** One more check after the config is read and before the part starts. */
    before: () => Promise<void> = () => Promise.resolve()
): Promise<void> => {
    const config = configPath(context.env, context.cwd);

    const env = {
        ...withStoredSecrets(context.env, dirname(config)),
        HAUMEA_CONFIG: config,
    };

    const known = await knownOf(context);

    const checked = await Effect.runPromise(
        readConfig(
            await forCheck(env),
            context.cwd,
            builtIn,
            known.kinds,
            known.plugins
        ).pipe(Effect.mapError((error) => new Problem(error.message)))
    );

    // A model address that is none would stop the part later, with the words of the URL parser.
    const address = modelUrlProblem(config, readSetup(config), checked);

    if (address !== undefined) throw new Problem(address);

    await before();
    Object.assign(process.env, env);
    await part();
};

/** The last line of a `haumea serve` that did not come up, as `start-failure.ts` says it for a failed part. */
const NOT_STARTED = "haumea did not start.";

/** Every host command by its first word. Plugins may claim only other names. */
const handlers = {
    init,
    secret,
    config,
    mcp,
    source,
    policy,
    tools,
    plugin: (context, words) => plugin(context, words, RESERVED),
    doctor,
    service,
    schema,
    // A config that is not valid stops the start here: the cause first, then that haumea did not start.
    serve: async (context) => {
        try {
            await run(context, () => import("../serve.ts"), []);
        } catch (error) {
            throw error instanceof Problem
                ? new Problem(`${error.message}\n${NOT_STARTED}`, {
                      cause: error,
                      code: error.code,
                  })
                : error;
        }
    },
    // `terminal` is the Source that `ask` runs itself (`dev/terminal.ts`). Offline it needs no model secret: the
    // config is checked as the offline harness reads it.
    ask: (context, words) =>
        run(
            context,
            () => import("../dev/ask.ts"),
            ["terminal"],
            words.includes("--offline")
                ? async (env) =>
                      (await import("../dev/offline.ts")).offlineEnv(
                          env,
                          context.cwd
                      )
                : undefined,
            // The Sources do not run in `ask`, so nothing else would find a mistake in the settings of one.
            () => checkSourceSettings(context)
        ),
    dev,
    backup: backupCommand,
    restore: restoreCommand,
    version: showVersion,
    "--version": showVersion,
    paths: showPaths,
    help: showHelp,
    "--help": showHelp,
} satisfies Record<HostCommand, Command>;

const COMMANDS: ReadonlyMap<string, Command> = new Map(
    HOST_COMMANDS.map((name) => [name, handlers[name]])
);

/** The commands a typing mistake may have meant: the host's, without the option forms. */
const shownCommands = HOST_COMMANDS.filter((name) => !name.startsWith("--"));

/** After a command that reads a part of the config only: one line when the whole config has mistakes. */
const noteMistakes = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const note = readsPart(words) ? await mistakesNote(context) : undefined;

    if (note !== undefined) context.say(note);
};

/** Run one command line. Answers the exit code. */
export const command = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<number> => {
    const [name = "help", ...rest] = words[0] === "-h" ? ["help"] : words;
    const known = COMMANDS.get(name);

    try {
        if (known !== undefined) {
            // A request for help is answered and nothing else is done: `haumea serve --help` starts nothing.
            if (asksForHelp(rest)) context.say(helpFor([name, ...rest]) ?? "");
            else {
                checkOptions([name, ...rest]);
                await known(context, rest);
                await noteMistakes(context, [name, ...rest]);
            }

            return 0;
        }

        if (await pluginCommand(context, name, rest, RESERVED)) return 0;

        context.say(
            `Unknown command: ${name}.${meantText(name, shownCommands)} \`haumea help\` lists the commands.`
        );

        return 1;
    } catch (error) {
        // A mistake a person can repair is said in plain words: a Problem, a config that cannot be read, or a
        // value of the setup that does not fit. Anything else is a fault of haumea, and is thrown.
        if (Schema.isSchemaError(error))
            context.say(mistakesText("The setup", configMistakes(error.issue)));
        else if (
            error instanceof Problem ||
            (error instanceof Error &&
                Predicate.isTagged(error, "ConfigFileError"))
        )
            context.say(error.message);
        else throw error;

        // A command that reads one part of the config said the mistake of that part: say how many there are.
        await noteMistakes(context, words);

        return error instanceof Problem ? error.code : 1;
    }
};

/** The command line of this process. */
export const start = async (): Promise<void> => {
    const streams = {
        input: process.stdin,
        output: process.stdout,
        terminal: process.stdin.isTTY === true,
    };

    const context: Context = {
        env: process.env,
        cwd: process.cwd(),
        say: (text) => console.log(text),
        readSecret: secretReader(streams),
        system: thisComputer(),
    };

    // Questions are for a person: a pipe or a script gets the plain commands.
    const code = await command(
        streams.terminal ? { ...context, ask: lineReader(streams) } : context,
        process.argv.slice(2)
    );

    if (code !== 0) process.exitCode = code;
};
