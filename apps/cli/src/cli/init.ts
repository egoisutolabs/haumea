// `haumea init`: make the home directory with a config that starts, and the secrets file for the model's key.
// At a terminal it asks for the model, so that `haumea serve` works right after it.
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, homeDir } from "@haumea/core/app/home.ts";
import { OPERATOR } from "@haumea/core/sources/console.ts";
import { Problem, type Context } from "./context.ts";
import { SCHEMA_REFERENCE, writeSchema } from "./schema.ts";
import { kindsOf } from "./source/kinds.ts";
import { fieldsAt, setSecrets, writeSetup, type Fields } from "./setup-file.ts";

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

/** An address of a model endpoint: http or https. */
const isEndpoint = (text: string): boolean => {
    try {
        return ["http:", "https:"].includes(new URL(text).protocol);
    } catch {
        return false;
    }
};

/**
 * Ask the person for the model: the endpoint, its key and the two model names. It answers the config with their
 * model names and stores the two secrets, or answers nothing when the person gave no endpoint.
 */
const asked = async (
    context: Context,
    ask: (question: string) => Promise<string>,
    home: string
): Promise<Fields | undefined> => {
    context.say(
        "haumea needs a model endpoint that speaks the OpenAI API, such as a LiteLLM proxy. Enter alone skips a question."
    );

    const url = (await ask("Model endpoint (URL): ")).trim();

    if (url === "") return undefined;

    if (!isEndpoint(url))
        throw new Problem(`Not an http or https address: ${url}`);

    const key = (await context.readSecret("Its key (not shown): ")).trim();
    const models = fieldsAt(STARTER, "models");

    // Enter alone keeps the model the starter names.
    const model = async (question: string, role: "worker" | "assessor") => {
        const named = String(models[role]);
        const answer = (await ask(`${question} [${named}]: `)).trim();

        return answer === "" ? named : answer;
    };

    const worker = await model("Model that does the work", "worker");
    const assessor = await model("Model that judges requests", "assessor");

    setSecrets(
        home,
        key === ""
            ? { LITELLM_URL: url }
            : { LITELLM_URL: url, LITELLM_API_KEY: key }
    );

    return { ...STARTER, models: { ...models, worker, assessor } };
};

const BY_HAND = [
    "  haumea secret set LITELLM_URL        the model endpoint (OpenAI-compatible)",
    "  haumea secret set LITELLM_API_KEY    its key",
];

/** Make the home directory, its first config and its secrets file. */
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

    setSecrets(home, {});

    const answers =
        context.ask === undefined
            ? undefined
            : await asked(context, context.ask, home);

    // The config names the schema next to it, so an editor completes and checks the file from the first edit.
    writeSetup(file, { $schema: SCHEMA_REFERENCE, ...(answers ?? STARTER) });

    const inHome = {
        ...context,
        env: { ...context.env, HAUMEA_CONFIG: file },
    };

    await writeSchema(home, inHome);

    // The home is a package of its own: a plugin file is an ES module, and a plugin package installs into it.
    if (!existsSync(join(home, "package.json")))
        writeFileSync(
            join(home, "package.json"),
            `${JSON.stringify({ name: "haumea-home", private: true, type: "module" }, null, 4)}\n`
        );

    // The kinds this setup can add, so that the person sees more than the one of the example.
    const kinds = await kindsOf(inHome)
        .then((all) => all.map((entry) => entry.kind))
        .catch(() => []);

    const others = kinds.filter(
        (kind) => kind !== "teams" && kind !== "console"
    );

    context.say(
        [
            `Made ${file}.`,
            "",
            "Next:",
            ...(answers === undefined ? BY_HAND : []),
            "  haumea doctor                        check the setup",
            "  haumea ask --offline                 try it with no model",
            "  haumea serve                         start it here, and talk to it in the dashboard it names",
            "  haumea service install               or run it in the background, from each login on",
            "  haumea mcp add <name> <url>          give it tools",
            "  haumea source add teams ops          let a team reach it",
            "  haumea plugin new <name>             write a plugin of your own: a tool, a hook, a command",
            ...(others.length === 0
                ? []
                : [
                      `                                       other kinds: ${others.join(", ")}`,
                  ]),
        ].join("\n")
    );
};
