// `haumea ask --offline`: a person drives one tool call through the real host with no model endpoint and no key.
// The rule model only names the call; the Policy, a hook's deny and confirm, Approvals and the Journal decide.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { STARTER } from "../src/cli/init.ts";
import { fieldsAt, writeSetup } from "../src/cli/setup-file.ts";
import { askOptions, askWords, offlineEnv } from "../src/dev/offline.ts";
import { haumea } from "./support/haumea-process.ts";

const PLUGIN = `
export default (haumea) => haumea.plugin({
    name: "demo",
    start: haumea.Effect.sync(() => { console.log("demo started"); }),
    tools: [
        haumea.tool({
            name: "demo_echo",
            description: "Repeat a text.",
            parameters: haumea.Schema.Struct({ text: haumea.Schema.String }),
            run: ({ text }) => haumea.Effect.sync(() => text),
        }),
        haumea.tool({
            name: "demo_secret",
            description: "A tool no rule names.",
            parameters: haumea.Schema.Struct({}),
            run: () => haumea.Effect.sync(() => "never"),
        }),
    ],
    hooks: haumea.hooks({
        toolCall: ({ call }) => haumea.Effect.sync(() => {
            if (call.args.text === "forbidden") return { deny: "That word is not allowed." };
            if (call.args.text === "risky") return { confirm: "This text needs a second look." };
        }),
    }),
});
`;

/** A fresh setup as `haumea init` writes it: the model endpoint and key are `env:` names with no value. */
const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-ask-offline-"));
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    const config = join(dir, "haumea.json");

    fs.mkdirSync(join(dir, "plugins"));
    fs.writeFileSync(join(dir, "plugins", "demo.mjs"), PLUGIN);
    writeSetup(config, {
        ...STARTER,
        policy: {
            ...fieldsAt(STARTER, "policy"),
            tools: [{ tool: "demo_echo", tier: "read" }],
        },
    });

    return config;
};

it("runs a named tool call through the Policy, a hook's deny and confirm, and an Approval, and reports the result with evidence", () => {
    const config = home();

    expect(JSON.stringify(STARTER)).toContain("env:LITELLM_API_KEY");

    const session = haumea(
        config,
        ["ask", "--offline"],
        [
            'call demo_echo {"text":"hello"}',
            'call demo_echo {"text":"forbidden"}',
            'call demo_echo {"text":"risky"}',
            "maybe",
            "approve",
            "call demo_secret {}",
            "who is on call?",
            "",
        ].join("\n")
    );

    const { output } = session;

    // It says at its start that it is offline and what that means.
    expect(output).toContain(
        "Offline: no model is called, and no model endpoint or key is needed."
    );
    expect(output).toContain("2 tools of plugins and tool servers: demo_echo");
    expect(output).toContain("demo started");

    // The allowed read ran, and the Report rests on the call.
    expect(output).toContain("haumea [result]> demo_echo answered [1]:\nhello");
    expect(output).toMatch(
        /\[1\] `demo_echo \{"text":"hello"\}` \(read [^)]+\): `hello`/
    );

    // The hook's refusal reaches the person as the reason.
    expect(output).toContain(
        "demo_echo did not run, or it failed: The plugin demo refused the call: That word is not allowed."
    );

    // The hook's confirm becomes an Approval that the person answers in the terminal.
    expect(output).toMatch(
        /haumea \[approval\]> .*demo: This text needs a second look\./s
    );
    // A word that is neither a yes nor a no is asked again; the word `approve` is a yes, not a silent denial.
    expect(output).toContain(
        'approve? (y/n) maybe\n"maybe" is neither: type y to run the call, or n to deny it.'
    );
    expect(output).toContain("approve? (y/n) approve");
    expect(output).toContain("demo_echo answered [1]:\nrisky");

    // No rule names the tool: the Policy refuses, whatever the model asked. The person reads the sentence
    // written for a person, with the command that adds the rule, and not the words for the agent.
    expect(output).toContain(
        "demo_secret did not run. haumea may not call `demo_secret`: no tool rule covers it. Add one: haumea policy tool demo_secret <tier>, or the dashboard's Policy › Tool permissions."
    );
    expect(output).not.toContain("report blocked");
    expect(output).not.toContain("never");

    // Any other text gets the syntax and the tools.
    expect(output).toContain(
        'This is the offline rule model: no real model reads your message. Type: call <tool> {"argument": "value"}. Tools here: demo_echo, demo_secret.'
    );

    // The summary at the end names each Ticket and the evidence the Journal holds.
    expect(output).toMatch(
        /evidence offline-\S+-call-1 \(demo_echo\): The answer of demo_echo\. "hello"/
    );
    expect(output).not.toMatch(/TransportError|ConfigFileError/);
    expect(session.status).toBe(0);
}, 120_000);

it("prints what a plugin's parts log with --logs, and the spans of the parts that ran with --trace", () => {
    const config = home();

    fs.writeFileSync(
        join(config, "..", "plugins", "chatty.mjs"),
        `export default (haumea) => haumea.plugin({
            name: "chatty",
            hooks: haumea.hooks({
                toolCall: ({ call }) => haumea.Effect.log("chatty saw " + call.tool),
            }),
        });`
    );

    const lines = 'call demo_echo {"text":"hello"}\n\n';
    const quiet = haumea(config, ["ask", "--offline"], lines);

    // Without the flags a session shows the conversation only.
    expect(quiet.output).toContain("demo_echo answered [1]:\nhello");
    expect(quiet.output).not.toContain("chatty saw demo_echo");
    expect(quiet.output).not.toContain("span plugin.");

    const { output, status } = haumea(
        config,
        ["ask", "--offline", "--logs", "--trace"],
        lines
    );

    expect(output).toContain("demo_echo answered [1]:\nhello");
    // The line a hook logged, with the plugin it came from; the host's own progress lines stay out.
    expect(output).toMatch(/chatty saw demo_echo \{[^}]*plugin: 'chatty'/);
    expect(output).not.toContain("[engine] decided");
    // One line for each part that ran, with its time and how it ended.
    expect(output).toMatch(
        /span plugin\.chatty\.hook\.toolCall \(\d+\.\d ms, ok\)/
    );
    expect(output).toMatch(
        /span plugin\.demo\.tool\.demo_echo \(\d+\.\d ms, ok\)/
    );
    expect(status).toBe(0);
}, 120_000);

it("still needs the model endpoint and key when it is not offline", () => {
    const session = haumea(home(), ["ask"], "\n");

    expect(session.output).toContain("LITELLM_URL");
    expect(session.status).not.toBe(0);
}, 60_000);

it("runs a drill on the cookbook's rule table model in both roles, with no model endpoint that answers", () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-ask-rules-"));
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    const config = join(dir, "haumea.json");

    fs.mkdirSync(join(dir, "plugins"));
    fs.copyFileSync(
        new URL("../../../examples/models/local-model.mjs", import.meta.url),
        join(dir, "plugins", "local-model.mjs")
    );
    writeSetup(config, {
        ...STARTER,
        // The main endpoint stays in the config. No role uses it, and nothing listens there.
        models: {
            url: "http://127.0.0.1:9/v1",
            apiKey: "none",
            worker: "plugin:rules",
            assessor: "plugin:rules",
        },
    });

    const session = haumea(
        config,
        ["ask"],
        "The disk of web-1 is full\nPlease restart checkout\n"
    );

    expect(session.output).toContain(
        "haumea [result]> Check the largest directories first. Delete nothing without an Approval."
    );
    expect(session.output).toContain(
        "haumea [result]> A restart is a write. Ask the on-call person before it."
    );
    expect(session.output).not.toContain("did not decide the candidate");
    expect(session.status).toBe(0);
}, 120_000);

it("loads one more plugin file for this run only with --plugin, and leaves the config as it was", () => {
    const config = home();
    const before = fs.readFileSync(config, "utf8");
    fs.writeFileSync(
        join(config, "..", "tryout.mjs"),
        `export default (haumea) => haumea.plugin({
            name: "tryout",
            tools: [haumea.tool({
                name: "tryout_shout",
                description: "Repeat a text in capitals.",
                parameters: haumea.Schema.Struct({ text: haumea.Schema.String }),
                run: ({ text }) => haumea.Effect.sync(() => text.toUpperCase()),
            })],
        });`
    );

    const session = haumea(
        config,
        ["ask", "--offline", "--plugin", "./tryout.mjs"],
        "\n"
    );

    expect(session.output).toContain("3 tools of plugins and tool servers:");
    expect(session.output).toContain("tryout_shout");
    expect(session.output).toContain(
        "Loaded for this run only: ./tryout.mjs. The config is not changed."
    );
    expect(session.status).toBe(0);
    expect(fs.readFileSync(config, "utf8")).toBe(before);

    // Without the option the file is not loaded.
    expect(haumea(config, ["ask", "--offline"], "\n").output).not.toContain(
        "tryout_shout"
    );
}, 120_000);

it("reads its option from the command line and refuses a word it does not know", () => {
    expect(askWords(["node", "haumea", "ask", "--offline"])).toEqual([
        "--offline",
    ]);
    // Another entry, such as a test that builds the layers, has no words.
    expect(askWords(["node", "script.mjs", "--offline"])).toEqual([]);
    expect(askOptions(["--offline"])).toEqual({
        offline: true,
        logs: false,
        trace: false,
        plugins: [],
    });
    expect(askOptions([])).toEqual({
        offline: false,
        logs: false,
        trace: false,
        plugins: [],
    });
    expect(askOptions(["--offline", "--logs", "--trace"])).toMatchObject({
        logs: true,
        trace: true,
    });
    expect(askOptions(["now"])).toEqual({
        problem:
            "haumea ask does not know now. Usage: haumea ask [--offline] [--logs] [--trace] [--plugin <file>]...",
    });
    expect(askOptions(["--offline", "--plugin", "./one.mjs"])).toMatchObject({
        offline: true,
        plugins: ["./one.mjs"],
    });
    expect(askOptions(["--plugin"])).toEqual({
        problem:
            "`--plugin` needs the file of a plugin after it. Usage: haumea ask [--offline] [--logs] [--trace] [--plugin <file>]...",
    });
});

it("gives the config a placeholder only for a model endpoint or key that has no value", () => {
    const config = home();
    const env = { HAUMEA_CONFIG: config };

    expect(offlineEnv(env, tmpdir())).toEqual({
        ...env,
        LITELLM_URL: "http://offline.invalid",
        LITELLM_API_KEY: "offline",
    });

    // A value in the environment or in the secrets file stays.
    fs.writeFileSync(join(config, "..", ".env"), "LITELLM_API_KEY=stored\n");
    expect(
        offlineEnv({ ...env, LITELLM_URL: "https://models.example" }, tmpdir())
    ).toEqual({ ...env, LITELLM_URL: "https://models.example" });

    // No config: the usual message about `haumea init` follows, with the environment as it is.
    const none = { HAUMEA_CONFIG: join(tmpdir(), "no-such-haumea.json") };

    expect(offlineEnv(none, tmpdir())).toBe(none);
});
