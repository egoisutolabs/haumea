// The `haumea` command: set a team's haumea up in its home directory, check it, and serve it.
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { configPath, homeDir, withSecrets } from "@haumea/core/app/home.ts";
import { version } from "../package.ts";
import { Problem, type Context } from "./context.ts";
import { doctor } from "./doctor.ts";
import { init } from "./init.ts";
import { mcp } from "./mcp.ts";
import { policy } from "./policy.ts";
import { secret } from "./secret.ts";
import { service } from "./service.ts";
import { thisComputer } from "./system.ts";
import { source } from "./source.ts";

const HELP = `haumea: an agent that runs all the time for a maintenance team

  haumea init                 make the home directory and a first config; it asks for the model
  haumea secret set NAME      store a secret the config names as env:NAME
  haumea mcp add|list|remove  the tool servers
  haumea source add|list|remove   where requests and events come from
  haumea policy [allow|tool|mode] who it obeys and what its tools may do
  haumea doctor               check the setup
  haumea serve                start it in this terminal
  haumea service install|uninstall|status|logs   run it in the background, from each login on
  haumea ask                  talk to it in this terminal, with no Source
  haumea paths                where the config, the secrets and the plugins are

The home directory is ~/.config/haumea (HAUMEA_HOME changes it).`;

/** Read one line. From a terminal the typed text is not shown. */
const readSecret = async (question: string): Promise<string> => {
    const hidden = process.stdin.isTTY === true;

    const terminal = createInterface({
        input: process.stdin,
        output: hidden
            ? new Writable({ write: (_c, _e, done) => done() })
            : process.stdout,
        terminal: hidden,
    });

    if (hidden) process.stdout.write(question);

    const answer = await terminal.question(hidden ? "" : question);

    terminal.close();

    if (hidden) process.stdout.write("\n");

    return answer;
};

/** Start a long-running part with the config and the secrets of the home directory in its environment. */
const run = async (
    context: Context,
    part: () => Promise<object>
): Promise<void> => {
    const config = configPath(context.env, context.cwd);

    Object.assign(process.env, withSecrets(context.env, dirname(config)), {
        HAUMEA_CONFIG: config,
    });
    await part();
};

/** Run one command line. Answers the exit code. */
export const command = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<number> => {
    const [name, ...rest] = words;

    try {
        if (name === "init") await init(context, rest);
        else if (name === "secret") await secret(context, rest);
        else if (name === "mcp") await mcp(context, rest);
        else if (name === "source") await source(context, rest);
        else if (name === "policy") await policy(context, rest);
        else if (name === "doctor") await doctor(context);
        else if (name === "service") await service(context, rest);
        else if (name === "serve")
            await run(context, () => import("../serve.ts"));
        else if (name === "ask")
            await run(context, () => import("../dev/ask.ts"));
        else if (name === "--version" || name === "version")
            context.say(version());
        else if (name === "paths") {
            const config = configPath(context.env, context.cwd);

            context.say(
                [
                    `home     ${homeDir(context.env)}`,
                    `config   ${config}`,
                    `secrets  ${join(dirname(config), ".env")}`,
                    `plugins  ${join(dirname(config), "plugins")}`,
                ].join("\n")
            );
        } else context.say(HELP);

        return name === undefined ||
            name === "help" ||
            name === "--help" ||
            [
                "init",
                "secret",
                "mcp",
                "source",
                "policy",
                "doctor",
                "service",
                "serve",
                "ask",
                "--version",
                "version",
                "paths",
            ].includes(name)
            ? 0
            : 1;
    } catch (error) {
        if (!(error instanceof Problem)) throw error;

        context.say(error.message);

        return 1;
    }
};

/** Read one line that is shown as the person types it. */
const ask = async (question: string): Promise<string> => {
    const terminal = createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    const answer = await terminal.question(question);

    terminal.close();

    return answer;
};

/** The command line of this process. */
export const start = async (): Promise<void> => {
    const context: Context = {
        env: process.env,
        cwd: process.cwd(),
        say: (text) => console.log(text),
        readSecret,
        system: thisComputer(),
    };

    // Questions are for a person: a pipe or a script gets the plain commands.
    const code = await command(
        process.stdin.isTTY === true ? { ...context, ask } : context,
        process.argv.slice(2)
    );

    if (code !== 0) process.exitCode = code;
};
