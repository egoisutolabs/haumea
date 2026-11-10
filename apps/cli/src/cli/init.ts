// `haumea init`: make the home directory with a config that starts, and the secrets file for the model's key.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, homeDir } from "@haumea/core/app/home.ts";
import { OPERATOR } from "@haumea/core/sources/console.ts";
import { Problem, type Context } from "./context.ts";
import { setSecrets, writeSetup, type Fields } from "./setup-file.ts";

/**
 * The first config: the dashboard's conversation as the one Source, its person as the one allowed person, no tool
 * and no rule. It acts on nothing by itself (`observe`) until the person adds to it.
 */
export const STARTER: Fields = {
    models: {
        url: "env:LITELLM_URL",
        apiKey: "env:LITELLM_API_KEY",
        worker: "claude-opus-5-5",
        assessor: "claude-sonnet-5-5",
    },
    sources: { console: { kind: "console" } },
    policy: {
        mode: "observe",
        rules: [],
        sources: {
            console: {
                allowed: [
                    { id: OPERATOR, name: "The person at the dashboard" },
                ],
                bots: [],
                admission: {},
            },
        },
        tools: [],
    },
    mcp: [],
};

export const init = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const home = homeDir(context.env);
    const file = join(home, CONFIG_FILE);

    if (existsSync(file) && !words.includes("--force"))
        throw new Problem(
            `${file} is there already. Change it with the other commands, or pass --force to start again.`
        );

    writeSetup(file, STARTER);
    setSecrets(home, {});

    // The home is a package of its own: a plugin file is an ES module, and a plugin package installs into it.
    if (!existsSync(join(home, "package.json")))
        writeFileSync(
            join(home, "package.json"),
            `${JSON.stringify({ name: "haumea-home", private: true, type: "module" }, null, 4)}\n`
        );

    context.say(
        [
            `Made ${file}.`,
            "",
            "Next:",
            "  haumea secret set LITELLM_URL        the model endpoint (OpenAI-compatible)",
            "  haumea secret set LITELLM_API_KEY    its key",
            "  haumea mcp add <name> <url>          give it tools",
            "  haumea source add teams ops          let a team reach it",
            "  haumea doctor                        check the setup",
            "  haumea serve                         start it",
        ].join("\n")
    );
};
