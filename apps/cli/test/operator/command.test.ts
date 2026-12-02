// What a new operator meets at the command: a piped secret, help for each command, a mistake in the config, and
// the way back from each change. Every message says what happened and what to do, and no command crashes.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { PolicyStore } from "@haumea/core/core/policy/store.ts";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { lineReader, secretReader } from "../../src/cli/terminal.ts";
import { USAGE, type Usage } from "../../src/cli/usage.ts";
import { home, started } from "./home.ts";

/** A pipe that holds `text` and then ends, as `printf text | haumea ...` gives it. */
const pipe = (text: string) => {
    const input = new PassThrough();

    input.end(text);

    return { input, output: new PassThrough(), terminal: false };
};

describe("a secret that is piped in", () => {
    it.each([
        ["no line end", "test-key"],
        ["a line end", "test-key\n"],
        ["a Windows line end", "test-key\r\n"],
    ])("is stored when the value has %s", async (_name, text) => {
        const at = home(secretReader(pipe(text)));

        await at.run("init");

        expect(await at.run("secret", "set", "LITELLM_API_KEY")).toBe(0);
        expect(readFileSync(join(at.directory, ".env"), "utf8")).toContain(
            "LITELLM_API_KEY=test-key\n"
        );
    });

    it("is refused with exit code 1 when the pipe is empty, and nothing is stored", async () => {
        const at = home(secretReader(pipe("")));

        await at.run("init");

        expect(await at.run("secret", "set", "LITELLM_API_KEY")).toBe(1);
        expect(at.said()).toContain("No value was given.");
        expect(readFileSync(join(at.directory, ".env"), "utf8")).toBe("");
    });

    it("answers a question with the empty text when the input ends before a line", async () => {
        expect(await lineReader(pipe(""))("Model endpoint: ")).toBe("");
        expect(await lineReader(pipe("typed\n"))("Model endpoint: ")).toBe(
            "typed"
        );
    });
});

/** Every host command line that has a usage: `serve`, `policy`, `policy tool`. */
const documented = Object.entries<Usage>(USAGE).flatMap(([name, usage]) => [
    [name],
    ...Object.keys(usage.parts ?? {}).map((part) => [name, part]),
]);

describe("help for each command", () => {
    it.each(
        documented.flatMap((words) => [
            [...words, "--help"],
            [...words, "-h"],
        ])
    )(
        "haumea %s %s %s prints the usage with an example, and does nothing else",
        async (...words) => {
            const at = home();
            const line = words.filter((word) => word !== undefined);

            expect(await at.run(...line)).toBe(0);
            expect(at.said()).toContain("Usage:");
            expect(at.said()).toContain("Example:");
            // Nothing ran: `init --help` made no config, and `serve --help` did not look for one.
            expect(existsSync(at.file)).toBe(false);
            expect(at.said()).not.toContain("No config");
        }
    );

    it("prints the same for `haumea help <command>` as for `--help`, and lists a group's sub-commands", async () => {
        const [byHelp, byOption] = [home(), home()];

        expect(await byHelp.run("help", "policy", "tool")).toBe(0);
        expect(await byOption.run("policy", "tool", "--help")).toBe(0);
        expect(byHelp.said()).toBe(byOption.said());
        expect(byHelp.said()).toContain(
            "haumea policy tool <pattern> --remove"
        );

        const group = home();

        expect(await group.run("help", "service")).toBe(0);

        for (const part of ["install", "uninstall", "status", "logs"])
            expect(group.said()).toContain(`haumea service ${part}`);
    });

    it("says of a word that is no command that it is none", async () => {
        const at = home();

        expect(await at.run("help", "sevre")).toBe(1);
        expect(at.said()).toContain("No command `haumea sevre`");
    });

    it.each([
        [["doctor", "--ofline"], "--ofline", "haumea doctor --offline"],
        [["serve", "--port", "4000"], "--port", "http.port"],
        [["policy", "tool", "x_*", "--delete"], "--delete", "--remove"],
        [["secret", "list", "--all"], "--all", "haumea secret list"],
    ])(
        "refuses the unknown option of haumea %j, names it and shows the usage",
        async (words, option, usage) => {
            const at = home();

            await at.run("init");
            at.clear();

            expect(await at.run(...words)).toBe(1);
            expect(at.said()).toContain(`Unknown option ${option}`);
            expect(at.said()).toContain(usage);
        }
    );
});

describe("a mistake in the config", () => {
    const READERS = [
        ["doctor", "--offline"],
        ["source", "list"],
        ["serve"],
        ["ask"],
    ];

    it.each(READERS)(
        "haumea %s %s explains an unknown key with the key it is close to, and the keys there are",
        async (...words) => {
            const at = await started();

            at.edit((config) => ({ ...config, http: { prot: 4100 } }));

            expect(await at.run(...words)).toBe(1);
            expect(at.said()).toContain(at.file);
            expect(at.said()).toContain(
                "`http.prot` is not a key of the config. Did you mean `http.port`? The keys of `http` are: port, host, adminPort."
            );
            expect(at.said()).not.toMatch(
                /SchemaError|PropertySignature| {4}at /
            );
        }
    );

    it("names every mistake at once: a wrong type with the value it found, a wrong word, a missing key", async () => {
        const at = await started();

        at.edit((config) => ({
            ...config,
            http: { port: "abc" },
            models: { url: "env:LITELLM_API_KEY", apiKey: "k", worker: "w" },
            policy: {
                ...Schema.decodeUnknownSync(PolicyConfig)(config["policy"]),
                mode: "watch",
            },
        }));

        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain("has 3 mistakes");
        expect(at.said()).toContain(
            '`http.port` must be a number, and it is the text "abc".'
        );
        expect(at.said()).toContain("`models.assessor` is missing.");
        expect(at.said()).toContain(
            '`policy.mode` must be one of "off", "observe", "auto", and it is the text "watch".'
        );
    });

    it.each([
        ["doctor", "--offline"],
        ["mcp", "list"],
        ["source", "list"],
        ["policy"],
        ["secret", "list"],
        ["serve"],
    ])(
        "haumea %s %s says where the file stops being JSON, with the line itself",
        async (...words) => {
            const at = await started();

            writeFileSync(at.file, '{\n    "models": {},\n    "mcp": [,]\n}\n');

            expect(await at.run(...words)).toBe(1);
            expect(at.said()).toContain(
                `${at.file} is not valid JSON at line 3, column 13`
            );
            expect(at.said()).toContain('  3 |     "mcp": [,]');
            expect(at.said()).not.toMatch(/SchemaError| {4}at /);
        }
    );

    it("shows a secret of the config as its name, never as its value", async () => {
        const at = await started();

        at.edit((config) => ({
            ...config,
            http: { port: "env:LITELLM_API_KEY" },
        }));

        expect(await at.run("doctor", "--offline")).toBe(1);
        expect(at.said()).toContain('it is the text "env:LITELLM_API_KEY"');
    });
});

/** What the first start does: the Policy of the config file becomes revision 1 of the state. */
const firstStart = async (at: Awaited<ReturnType<typeof started>>) => {
    const state = sqliteAt(join(at.directory, "state", "haumea.db"));

    await Effect.runPromise(
        Effect.flatMap(PolicyStore, (store) =>
            store.seed(
                Schema.decodeUnknownSync(PolicyConfig)(at.read()["policy"])
            )
        ).pipe(Effect.provide(state))
    );

    return () =>
        Effect.runPromise(
            Effect.flatMap(PolicyStore, (store) => store.current).pipe(
                Effect.provide(state)
            )
        );
};

describe("undoing a change of the Policy", () => {
    it("numbers the tool rules, and removes one by its pattern or by its number, in the config file", async () => {
        const at = await started();

        await at.run("policy", "tool", "builds_echo", "read");
        await at.run("policy", "tool", "builds_typo_*", "read");
        await at.run("policy", "tool", "builds_exit", "deny");
        at.clear();
        await at.run("policy");

        expect(at.said()).toMatch(/ 1 {2}deny {5}builds_exit/);
        expect(at.said()).toMatch(/ 3 {2}read {5}builds_typo_\*/);
        expect(at.said()).toContain("haumea policy tool <pattern> --remove");

        expect(
            await at.run("policy", "tool", "builds_typo_*", "--remove")
        ).toBe(0);
        expect(await at.run("policy", "tool", "1", "--remove")).toBe(0);
        expect(
            Schema.decodeUnknownSync(PolicyConfig)(at.read()["policy"]).tools
        ).toEqual([{ tool: "builds_echo", tier: "read" }]);
    });

    it("removes a tool rule as a new revision once haumea has started, and leaves the file alone", async () => {
        const at = await started();

        await at.run("policy", "tool", "builds_typo_*", "read");

        const current = await firstStart(at);
        const before = readFileSync(at.file, "utf8");

        at.clear();
        expect(
            await at.run("policy", "tool", "builds_typo_*", "--remove")
        ).toBe(0);
        expect(at.said()).toContain("revision 2");
        expect((await current()).policy.tools).toEqual([]);
        expect(readFileSync(at.file, "utf8")).toBe(before);
    });

    it("says which rules there are when it is asked to remove one that is not there", async () => {
        const at = await started();

        await at.run("policy", "tool", "builds_echo", "read");
        at.clear();

        expect(await at.run("policy", "tool", "nosuch_*", "--remove")).toBe(1);
        expect(at.said()).toContain("No tool rule nosuch_*");
        expect(at.said()).toContain("builds_echo");
    });

    it("takes a person off the allowed list of a Source, and says who is on it when the person is not", async () => {
        const at = await started();

        await at.run("policy", "allow", "console", "alice", "Alice Oncall");
        at.clear();
        await at.run("policy");
        expect(at.said()).toContain("Alice Oncall (alice)");

        expect(await at.run("policy", "disallow", "console", "alice")).toBe(0);
        expect(
            Schema.decodeUnknownSync(PolicyConfig)(at.read()["policy"]).sources[
                "console"
            ]?.allowed.map((person) => person.id)
        ).not.toContain("alice");

        at.clear();
        expect(await at.run("policy", "disallow", "console", "alice")).toBe(1);
        expect(at.said()).toContain(
            "alice is not allowed on console. Allowed there:"
        );
    });

    it("says that an edit of the file's policy after the first start is not in force, and where to change it", async () => {
        const at = await started();

        await firstStart(at);
        await at.run("policy");
        await at.run("doctor", "--offline");
        expect(at.said()).not.toContain("is not in force");

        at.edit((config) => ({
            ...config,
            policy: {
                ...Schema.decodeUnknownSync(PolicyConfig)(config["policy"]),
                mode: "auto",
            },
        }));
        at.clear();

        for (const words of [["policy"], ["doctor", "--offline"]]) {
            at.clear();
            expect(await at.run(...words)).toBe(0);
            expect(at.said()).toContain(
                `The \`policy\` in ${at.file} is not in force`
            );
            expect(at.said()).toContain("`haumea policy import`");
            expect(at.said()).toContain("`haumea policy export`");
            expect(at.said()).toContain("the dashboard's Policy page");
        }
    });

    it("keeps quiet about the file when only the commands changed the Policy after the first start", async () => {
        const at = await started();

        await firstStart(at);
        await at.run("policy", "mode", "auto");
        at.clear();
        await at.run("policy");

        expect(at.said()).toContain("mode: auto");
        expect(at.said()).not.toContain("is not in force");
    });
});

describe("what a command says of a wrong word", () => {
    it.each([
        [
            ["policy", "tool", "builds_echo", "reed"],
            '"reed" is not a tier: read, auto, confirm or deny.',
        ],
        [
            ["policy", "mode", "automatic"],
            '"automatic" is not a mode: off, observe or auto.',
        ],
        [
            ["secret", "set", "lower-case"],
            '"lower-case" is not a name of a secret.',
        ],
        [
            ["source", "add", "webhook", "Bad Id"],
            '"Bad Id" cannot be the id of a Source.',
        ],
        [["mcp", "add", "onlyname"], "Say how to reach onlyname"],
    ])("haumea %j: %s", async (words, message) => {
        const at = await started();

        expect(await at.run(...words)).toBe(1);
        expect(at.said()).toContain(message);
        expect(at.said()).toContain("Usage:");
    });

    it("names the Sources and the tool servers there are when it is asked to remove one that is not there", async () => {
        const at = await started();

        await at.run("mcp", "add", "builds", "--", "node", "x");
        at.clear();

        expect(await at.run("mcp", "remove", "nosuch")).toBe(1);
        expect(at.said()).toContain(
            "No tool server nosuch. The tool servers: builds."
        );
        expect(await at.run("source", "remove", "nosuch")).toBe(1);
        expect(at.said()).toContain("No Source nosuch. The Sources: console.");
    });

    it("says that a deny rule goes to the top of the list", async () => {
        const at = await started();

        expect(await at.run("policy", "tool", "builds_exit", "deny")).toBe(0);
        expect(at.said()).toContain("A deny rule goes to the top of the list");
    });

    it("names the other Source kinds after init, not only the one of its example", async () => {
        const at = home();

        expect(await at.run("init")).toBe(0);
        expect(at.said()).toMatch(/other kinds: .*webhook/);
    });
});
