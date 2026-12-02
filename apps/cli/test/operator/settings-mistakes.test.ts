// A mistake inside a Source's settings, or inside a tool server's entry, is told in the same list and the same
// words as every other config mistake, by every command, and never as a schema error or a stack.
import { describe, expect, it } from "vitest";
import { haumea } from "../support/haumea-process.ts";
import { started } from "./home.ts";

const SEKRET =
    "`sources.ci.settings.sekret` is not a setting of a webhook Source. Did you mean `secret`? Its settings are: secret, header, path, id, thread, text, row, sender, meta, notify, signal.";

const withWrongSetting = async () => {
    const at = await started();

    await at.run("source", "add", "webhook", "ci");
    await at.run("secret", "set", "CI_SECRET");
    at.edit((config) => ({
        ...config,
        sources: {
            console: { kind: "console" },
            ci: {
                kind: "webhook",
                settings: {
                    secret: "env:CI_SECRET",
                    thread: "{thread}",
                    text: "{text}",
                    sekret: "x",
                    row: 5,
                },
            },
        },
    }));
    at.clear();

    return at;
};

describe("a mistake in the settings of a Source", () => {
    it("is named by doctor with the setting the person meant, and every mistake of the settings at once", async () => {
        const at = await withWrongSetting();

        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain("has 2 mistakes:");
        expect(at.said()).toContain(SEKRET);
        expect(at.said()).toContain(
            "`sources.ci.settings.row` must be a text, and it is the number 5."
        );
        expect(at.said()).not.toMatch(/SchemaError|SourceError|\n\s+at /);
    });

    it("is in one list with the mistakes of the rest of the config", async () => {
        const at = await withWrongSetting();

        at.edit((config) => ({ ...config, modles: {} }));
        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain("has 3 mistakes:");
        expect(at.said()).toContain("`modles` is not a key of the config.");
        expect(at.said()).toContain(SEKRET);
    });

    it("is said in the same words by `source list` and by `ask`", async () => {
        const at = await withWrongSetting();

        expect(await at.run("source", "list")).toBe(1);
        expect(at.said()).toContain(SEKRET);
        at.clear();
        expect(await at.run("ask", "--offline")).toBe(1);
        expect(at.said()).toContain(SEKRET);
    });

    it("stops `haumea serve` with the same lines, and no schema error and no stack", async () => {
        const at = await withWrongSetting();
        const serve = haumea(at.file, ["serve"]);

        expect(serve.status).toBe(1);
        expect(serve.output).toContain(SEKRET);
        expect(serve.output).not.toMatch(/SchemaError|SourceError|\n\s+at /);
    }, 60_000);

    it("never shows the text of a setting, which may be a secret", async () => {
        const at = await withWrongSetting();

        at.edit((config) => ({
            ...config,
            sources: {
                console: { kind: "console" },
                ci: {
                    kind: "webhook",
                    settings: { secret: 5, thread: ["hunter2"], text: "t" },
                },
            },
        }));
        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain(
            "`sources.ci.settings.secret` must be a text, and it is the number 5."
        );
        expect(at.said()).toContain(
            "`sources.ci.settings.thread` must be a text, and it is a list."
        );
        expect(at.said()).not.toContain("hunter2");
    });

    it("says for a command that reads the config without the plugins that the Source settings were not checked", async () => {
        const at = await withWrongSetting();

        at.edit((config) => ({ ...config, policy: { mode: "sometimes" } }));
        expect(await at.run("policy")).toBe(1);
        expect(at.said()).toContain(
            "This was checked without the Source kinds: `haumea doctor` also checks the settings of each Source."
        );
    });
});

describe("a mistake in a tool server's entry", () => {
    it("names the one wrong key of the form the entry is nearest to", async () => {
        const at = await started();

        at.edit((config) => ({
            ...config,
            mcp: [{ name: "builds", comand: "node" }],
        }));
        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain(
            "has a mistake: `mcp[0].comand` is not a key of the config. Did you mean `mcp[0].command`, which is needed and missing? The keys of `mcp[0]` are: name, command, protocol, args, env."
        );
        expect(at.said()).not.toContain("is missing.");
        expect(at.said()).not.toContain("url");
    });
});

describe("a secret the config names that has no value", () => {
    it("is called a secret, with the setting that uses it and the command that stores it", async () => {
        const at = await started();

        await at.run("source", "add", "webhook", "ci");
        at.clear();
        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain(
            "The secret CI_SECRET (for `sources.ci.settings.secret`) is not set, or is empty. Store it with `haumea secret set CI_SECRET`, or set it in the environment."
        );
    });
});

describe("how many mistakes a config has", () => {
    /** The three mistakes of one person: a wrong type, a misspelt key that is needed, and one that is not. */
    const withThree = async () => {
        const at = await started();

        await at.run("source", "add", "webhook", "ci");
        await at.run("secret", "set", "CI_SECRET");
        await at.run("mcp", "add", "builds", "--", "node", "server.mjs");
        at.edit((config) => ({
            ...config,
            sources: {
                console: { kind: "console" },
                ci: {
                    kind: "webhook",
                    settings: {
                        sekret: "env:CI_SECRET",
                        thread: 5,
                        text: "{text}",
                        notify: { source: "console", adress: "x" },
                    },
                },
            },
        }));
        at.clear();

        return at;
    };

    it("counts a needed key that is misspelt one time, not as a key that is unknown and a key that is missing", async () => {
        const at = await withThree();

        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain("has 3 mistakes:");
        expect(at.said()).toContain(
            "`sources.ci.settings.sekret` is not a setting of a webhook Source. Did you mean `secret`, which is needed and missing?"
        );
        expect(at.said()).toContain(
            "`sources.ci.settings.notify.adress` is not a setting of a webhook Source. Did you mean `address`, which is needed and missing?"
        );
        expect(at.said()).not.toContain("is missing:");
    });

    it.each([[["policy"]], [["secret", "list"]], [["mcp", "list"]]])(
        "is said in one line by `haumea %j`, which reads a part of the config only",
        async (words) => {
            const at = await withThree();

            expect(await at.run(...words)).toBe(0);
            expect(at.said().split("\n").at(-1)).toBe(
                `${at.file} has 3 mistakes: \`haumea doctor\` shows them.`
            );
        }
    );

    it("is said with the whole count when the part the command reads has one of them", async () => {
        const at = await withThree();

        at.edit((config) => ({
            ...config,
            policy: { ...Object(config["policy"]), mode: "watch" },
        }));
        expect(await at.run("policy")).toBe(1);
        expect(at.said()).toContain("has a mistake: `policy.mode` must be");
        expect(at.said().split("\n").at(-1)).toBe(
            `${at.file} has 4 mistakes: \`haumea doctor\` shows them.`
        );
    });

    it("says nothing after a command on a config that fits, or one whose only gap is a secret", async () => {
        const at = await started();

        await at.run("source", "add", "webhook", "ci");
        at.clear();
        expect(await at.run("policy")).toBe(0);
        expect(await at.run("mcp", "list")).toBe(0);
        expect(at.said()).not.toContain("mistake");
    });
});

describe("a setting that names a Source", () => {
    it("must name a Source the config has: a `notify` of a Source that is not there stops doctor", async () => {
        const at = await started();

        await at.run("source", "add", "webhook", "ci");
        await at.run("secret", "set", "CI_SECRET");
        at.edit((config) => ({
            ...config,
            sources: {
                console: { kind: "console" },
                ci: {
                    kind: "webhook",
                    settings: {
                        secret: "env:CI_SECRET",
                        thread: "{thread}",
                        text: "{text}",
                        notify: { source: "consol", address: "c1" },
                    },
                },
            },
            destinations: [
                {
                    id: "devops",
                    description: "The DevOps channel.",
                    channel: { source: "nowhere", address: "c2" },
                },
            ],
        }));
        at.clear();

        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain("has 2 mistakes:");
        expect(at.said()).toContain(
            '`sources.ci.settings.notify.source` names the Source "consol", and the config has no Source with that id. Did you mean "console"? Its Sources are: console, ci.'
        );
        expect(at.said()).toContain(
            '`destinations[0].channel.source` names the Source "nowhere", and the config has no Source with that id. Its Sources are: console, ci.'
        );

        at.edit((config) => ({
            ...config,
            destinations: [],
            sources: {
                ...Object(config["sources"]),
                ci: {
                    kind: "webhook",
                    settings: {
                        secret: "env:CI_SECRET",
                        thread: "{thread}",
                        text: "{text}",
                        notify: { source: "console", address: "c1" },
                    },
                },
            },
        }));
        at.clear();
        expect(await at.run("doctor", "--offline")).toBe(0);
    });
});
