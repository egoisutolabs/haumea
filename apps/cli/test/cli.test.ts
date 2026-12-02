// Tests of the `haumea` command: a person sets haumea up in a home directory without opening a file of haumea.
import {
    existsSync,
    mkdtempSync,
    readFileSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { readConfig } from "@haumea/core/app/config.ts";
import { configPath, withSecrets } from "@haumea/core/app/home.ts";
import type { Context } from "../src/cli/context.ts";
import { command } from "../src/cli/main.ts";
import { thisComputer } from "../src/cli/system.ts";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { PolicyStore } from "@haumea/core/core/policy/store.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";

const SERVER = fileURLToPath(
    new URL(
        "../../../packages/core/test/support/mcp-server.mjs",
        import.meta.url
    )
);

/** A new home directory, the command on it, and what the command said. */
const home = (secrets: ReadonlyArray<string> = []) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-home-"));
    const said: Array<string> = [];
    const typed = [...secrets];

    const context: Context = {
        env: { HAUMEA_HOME: directory, PATH: process.env["PATH"] },
        cwd: directory,
        say: (text) => said.push(text),
        readSecret: () => Promise.resolve(typed.shift() ?? ""),
    };

    const file = join(directory, "haumea.json");

    return {
        directory,
        file,
        context,
        said: () => said.join("\n"),
        run: (...words: ReadonlyArray<string>) => command(context, words),
        config: () =>
            Schema.decodeUnknownSync(
                Schema.fromJsonString(
                    Schema.Struct({
                        sources: Schema.Record(Schema.String, Schema.Json),
                        mcp: Schema.Array(
                            Schema.Record(Schema.String, Schema.Json)
                        ),
                        policy: PolicyConfig,
                    })
                )
            )(readFileSync(file, "utf8")),
    };
};

const mode = (path: string) => statSync(path).mode & 0o777;

describe("haumea init and secret", () => {
    it("makes a config that starts once the two model secrets are stored, in files only the owner reads", async () => {
        const at = home(["http://127.0.0.1:9/v1", "k-1 with a space"]);

        expect(await at.run("init")).toBe(0);
        expect(await at.run("secret", "set", "LITELLM_URL")).toBe(0);
        expect(await at.run("secret", "set", "LITELLM_API_KEY")).toBe(0);

        const config = await Effect.runPromise(
            readConfig(at.context.env, at.directory)
        );

        expect(config.models.apiKey).toBe("k-1 with a space");
        expect(config.state?.path).toBe(
            join(at.directory, "state", "haumea.db")
        );
        expect(mode(at.file)).toBe(0o600);
        expect(mode(join(at.directory, ".env"))).toBe(0o600);
        // A secret is stored, never said.
        expect(at.said()).not.toContain("k-1");
    });

    it("stores a secret with quotes, a backslash, a hash or a space so that haumea reads the same value", async () => {
        const values = ['abc"def', "a\\b", "it's", "a#b", "x y", "$HOME"];

        for (const value of values) {
            const at = home(["http://127.0.0.1:9/v1", value]);

            await at.run("init");
            await at.run("secret", "set", "LITELLM_URL");
            expect(await at.run("secret", "set", "LITELLM_API_KEY")).toBe(0);

            const config = await Effect.runPromise(
                readConfig(at.context.env, at.directory)
            );

            expect(config.models.apiKey).toBe(value);
        }
    });

    it("does not write over a config that is there, and says which secrets are missing", async () => {
        const at = home();

        await at.run("init");
        writeFileSync(at.file, readFileSync(at.file, "utf8"));

        expect(await at.run("init")).toBe(1);
        expect(await at.run("secret", "set", "bad name")).toBe(1);
        expect(await at.run("secret", "list")).toBe(0);
        expect(at.said()).toMatch(/LITELLM_API_KEY\s+MISSING/);
        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toContain("haumea secret set NAME");
    });

    it("answers 1 with a hint for a command before init, and for a command it does not know", async () => {
        const at = home();

        expect(await at.run("mcp", "list")).toBe(1);
        expect(at.said()).toContain("haumea init");
        expect(await at.run("nonsense")).toBe(1);
        expect(await at.run()).toBe(0);
    });
});

describe("haumea mcp and source", () => {
    it("adds a tool server by URL or by command, refuses a second one of the same name, and removes it", async () => {
        const at = home();

        await at.run("init");
        await at.run(
            "mcp",
            "add",
            "jira",
            "https://jira.example/mcp",
            "--header",
            "Authorization=env:JIRA_AUTH"
        );
        await at.run("mcp", "add", "demo", "--env", "A=b", "--", "node", "x");

        // A second server of a name would replace one that works, with no word: it is refused.
        expect(await at.run("mcp", "add", "demo", "--", "node", SERVER)).toBe(
            1
        );
        expect(at.said()).toContain("There is a tool server demo already");
        expect(at.said()).toContain("haumea mcp remove demo");

        expect(at.config().mcp).toEqual([
            {
                name: "jira",
                url: "https://jira.example/mcp",
                headers: { Authorization: "env:JIRA_AUTH" },
            },
            { name: "demo", command: "node", args: ["x"], env: { A: "b" } },
        ]);
        expect(await at.run("mcp", "add", "Bad Name", "http://x")).toBe(1);
        expect(await at.run("mcp", "add", "both", "http://x", "--", "y")).toBe(
            1
        );
        expect(await at.run("mcp", "remove", "jira")).toBe(0);
        expect(await at.run("mcp", "remove", "jira")).toBe(1);
        expect(at.config().mcp).toHaveLength(1);
    });

    it("adds a Source with its secrets as references and its part of the Policy, and removes both", async () => {
        const at = home();

        await at.run("init");

        expect(await at.run("source", "add", "teams", "ops")).toBe(0);
        expect(at.config().sources["ops"]).toEqual({
            kind: "teams",
            settings: {
                appId: "env:OPS_APP_ID",
                appPassword: "env:OPS_APP_PASSWORD",
                tenantId: "env:OPS_TENANT_ID",
            },
        });
        expect(at.config().policy.sources["ops"]?.allowed).toEqual([]);
        expect(at.said()).toContain("haumea secret set OPS_APP_PASSWORD");
        expect(await at.run("source", "add", "teams", "ops")).toBe(1);
        expect(await at.run("source", "add", "teams", "Not An Id")).toBe(1);

        expect(await at.run("source", "remove", "ops")).toBe(0);
        expect(at.config().sources["ops"]).toBeUndefined();
        expect(at.config().policy.sources["ops"]).toBeUndefined();
        expect(await at.run("source", "remove", "ops")).toBe(1);
    });
});

describe("haumea policy", () => {
    it("changes the config file's Policy before the first start: a person, a tool rule, the mode", async () => {
        const at = home();

        await at.run("init");
        await at.run("source", "add", "teams", "ops");
        await at.run("policy", "allow", "ops", "u-1", "Oncall", "lead");
        await at.run("policy", "tool", "jira_get_*", "read");
        await at.run("policy", "tool", "jira_delete_*", "deny");
        await at.run("policy", "tool", "jira_get_*", "confirm");
        await at.run("policy", "mode", "auto");

        const policy = at.config().policy;

        expect(policy.mode).toBe("auto");
        expect(policy.sources["ops"]?.allowed).toEqual([
            { id: "u-1", name: "Oncall lead" },
        ]);
        // The first match wins: a deny is put first, and a pattern has one rule.
        expect(policy.tools).toEqual([
            { tool: "jira_delete_*", tier: "deny" },
            { tool: "jira_get_*", tier: "confirm" },
        ]);
        expect(await at.run("policy", "tool", "x", "sometimes")).toBe(1);
        expect(await at.run("policy", "allow", "nowhere", "u-2")).toBe(1);
        expect(at.said()).toContain("not configured");
    });

    it("saves a revision in the state once haumea has started on it, and leaves the file", async () => {
        const at = home();

        await at.run("init");

        const state = sqliteAt(join(at.directory, "state", "haumea.db"));
        const stored = Effect.flatMap(PolicyStore, (store) => store.current);

        // What the first start does: the file's Policy becomes revision 1.
        await Effect.runPromise(
            Effect.flatMap(PolicyStore, (store) =>
                store.seed(at.config().policy)
            ).pipe(Effect.provide(state))
        );

        const before = readFileSync(at.file, "utf8");

        expect(await at.run("policy", "tool", "demo_*", "read")).toBe(0);
        expect(at.said()).toContain("revision 2");

        const now = await Effect.runPromise(stored.pipe(Effect.provide(state)));

        expect(now.revision).toBe(2);
        expect(now.by).toBe("operator (haumea command)");
        expect(now.policy.tools).toEqual([{ tool: "demo_*", tier: "read" }]);
        expect(readFileSync(at.file, "utf8")).toBe(before);

        expect(await at.run("policy")).toBe(0);
        expect(at.said()).toContain("Policy revision 2");
    });
});

describe("what the command shows, and what it refuses", () => {
    it("lists the tool servers and the Sources with their routes", async () => {
        const at = home();

        await at.run("init");
        expect(await at.run("mcp", "list")).toBe(0);
        expect(at.said()).toContain("No tool server");

        await at.run("mcp", "add", "demo", "--", "node", SERVER);
        await at.run("mcp", "add", "jira", "https://jira.example/mcp");
        await at.run("source", "add", "webhook", "builds");
        expect(await at.run("mcp", "list")).toBe(0);
        expect(at.said()).toMatch(/demo\s+node .*mcp-server\.mjs/);
        expect(at.said()).toMatch(/jira\s+https:\/\/jira\.example\/mcp/);
        expect(await at.run("source", "list")).toBe(0);
        expect(at.said()).toMatch(/builds\s+webhook\s+.*\/sources\/builds/);
    });

    it("answers 1 with the usage for a part of a command it does not know", async () => {
        const at = home();

        await at.run("init");

        for (const words of [
            ["secret", "show"],
            ["mcp", "rename"],
            ["source", "rename"],
            ["policy", "forget"],
        ])
            expect(await at.run(...words)).toBe(1);

        expect(at.said()).toContain("haumea secret set NAME");
        expect(at.said()).toContain("Usage:");
    });

    it("says its version, its paths and its help", async () => {
        const at = home();

        expect(await at.run("version")).toBe(0);
        expect(await at.run("--version")).toBe(0);
        expect(await at.run("paths")).toBe(0);
        expect(at.said()).toContain(`config   ${at.file}`);
        expect(at.said()).toContain(`secrets  ${join(at.directory, ".env")}`);
        expect(await at.run("help")).toBe(0);
        expect(at.said()).toContain("haumea service install");
    });

    it("refuses a secret that the secrets file cannot hold as it is, and stores nothing of it", async () => {
        const at = home(["http://127.0.0.1:9/v1", "a'b\"c`d\ne"]);

        await at.run("init");
        await at.run("secret", "set", "LITELLM_URL");
        expect(await at.run("secret", "set", "LITELLM_API_KEY")).toBe(1);
        expect(at.said()).toContain("cannot be written to the secrets file");
        expect(readFileSync(join(at.directory, ".env"), "utf8")).not.toContain(
            "LITELLM_API_KEY"
        );
    });
});

describe("the computer a service is installed on", () => {
    it("runs a program of the system, and answers its code and what it printed", async () => {
        const computer = thisComputer();

        expect(
            await computer.run(process.execPath, ["-e", "console.log('up')"])
        ).toEqual({ code: 0, text: "up\n" });
        expect(
            (await computer.run(process.execPath, ["-e", "process.exit(3)"]))
                .code
        ).toBe(3);
        // A program that is not there is a failure, not a crash of the command.
        expect((await computer.run("/no/such/program", [])).code).toBe(1);
        expect(computer.command[1]).toMatch(/bin\/haumea\.mjs$/);
    });
});

describe("haumea doctor", () => {
    it("connects to the tool servers and names the tools no rule lets haumea call", async () => {
        const at = home(["http://127.0.0.1:9/v1", "k"]);

        await at.run("init");
        await at.run("secret", "set", "LITELLM_URL");
        await at.run("secret", "set", "LITELLM_API_KEY");
        await at.run("mcp", "add", "demo", "--", "node", SERVER);
        await at.run("policy", "tool", "demo_echo", "read");
        await at.run("policy", "tool", "jira_*", "read");

        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(at.said()).toContain("tool server demo: 4 tools");
        expect(at.said()).toContain("no tool rule names 3 of 4 tools");
        expect(at.said()).toContain("tool rules that match no tool: jira_*");
        expect(at.said()).toContain(
            "Ready as far as checked without the network: haumea serve"
        );
    });

    it("says that the dashboard is off when its port is 0, and names no address", async () => {
        const at = home(["http://127.0.0.1:9/v1", "k"]);

        await at.run("init");
        await at.run("secret", "set", "LITELLM_URL");
        await at.run("secret", "set", "LITELLM_API_KEY");

        const file = join(at.directory, "haumea.json");
        const config = JSON.parse(readFileSync(file, "utf8"));

        writeFileSync(
            file,
            JSON.stringify({ ...config, http: { adminPort: 0 } })
        );

        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(at.said()).toContain("the dashboard is off");
        expect(at.said()).not.toContain("127.0.0.1:0");
    });

    it("fails for a tool server that does not connect, with its cause", async () => {
        const at = home(["http://127.0.0.1:9/v1", "k"]);

        await at.run("init");
        await at.run("secret", "set", "LITELLM_URL");
        await at.run("secret", "set", "LITELLM_API_KEY");
        await at.run("mcp", "add", "gone", "--", "node", "/no/such/server.mjs");

        expect(await at.run("doctor")).toBe(1);
        expect(at.said()).toMatch(/✗ tool server gone: .+/);
    });
});

describe("where the setup is", () => {
    it("reads the named config, then the one of the directory it starts in, then the home's", () => {
        const at = home();
        const other = mkdtempSync(join(tmpdir(), "haumea-cwd-"));
        const env = at.context.env;

        expect(configPath(env, other)).toBe(at.file);

        writeFileSync(join(other, "haumea.json"), "{}");

        expect(configPath(env, other)).toBe(join(other, "haumea.json"));
        expect(configPath({ ...env, HAUMEA_CONFIG: "x.json" }, other)).toBe(
            join(other, "x.json")
        );
        expect(existsSync(at.file)).toBe(false);
    });

    it("lets a variable of the environment win over the secrets file", () => {
        const at = home();

        writeFileSync(join(at.directory, ".env"), 'A=file\nB="two words"\n');

        expect(withSecrets({ A: "env", C: undefined }, at.directory)).toEqual({
            A: "env",
            B: "two words",
        });
    });
});
