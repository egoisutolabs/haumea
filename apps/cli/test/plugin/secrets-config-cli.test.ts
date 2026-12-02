// Owns the rule that a plugin command prints no secret of the setup, whatever part of the config names it.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { command } from "../../src/cli/main.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = (body: string) => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-cli-config-secret-"));
    const config = join(dir, "haumea.json");
    const said: Array<string> = [];
    mkdirSync(join(dir, "plugins"));
    writeFileSync(
        join(dir, "plugins", "private.mjs"),
        `export default h=>h.configure({settings: h.Settings()("private", h.Schema.Struct({token:h.Schema.String,team:h.Schema.String})), make:({token,team})=>{${body}}});`
    );
    writeFileSync(join(dir, ".env"), "STORED_ONLY=stored9999\n");
    writeSetup(config, {
        pluginSettings: { private: { token: "env:TOKEN", team: "payments" } },
        models: { apiKey: "env:MODEL_KEY" },
        mcp: { tracker: { headers: { Authorization: "env:TRACKER_AUTH" } } },
        sources: {
            oncall: {
                kind: "webhook",
                settings: { secret: "env:ONCALL_SECRET" },
            },
        },
    });
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

    const context = {
        cwd: dir,
        env: {
            HAUMEA_CONFIG: config,
            TOKEN: "abc12",
            ONCALL_SECRET: "hunter2222",
            MODEL_KEY: "model7777",
            TRACKER_AUTH: "Bearer tracker8888",
        },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    return {
        said: () => said.join("\n"),
        cli: (...words: Array<string>) => command(context, words),
    };
};

const run = (say: string) =>
    `return h.plugin({commands:[h.command({name:"private",description:"probe",run:(w)=>h.Effect.gen(function*(){const real=yield* h.CurrentCommand;const lines=[];const c={env:real.env,secrets:real.secrets,settings:real.settings,config:real.config,cwd:real.cwd,say:t=>lines.push(t)};let thrown;try{${say}}catch(error){thrown=error}for(const line of lines)yield* real.say(line);if(thrown!==undefined)return yield* h.Effect.fail(thrown);})})]});`;

it("redacts a Source's secret that a command reads from its settings, says and throws", async () => {
    const at = home(
        run(
            'c.say("source "+JSON.stringify(c.settings("oncall")));c.say("secret "+c.secrets.ONCALL_SECRET);throw new Error("failed with "+c.secrets.ONCALL_SECRET)'
        )
    );

    expect(await at.cli("private")).toBe(1);
    expect(at.said()).not.toContain("hunter2222");
    expect(at.said()).toContain(
        'source {"secret":"[redacted:env:ONCALL_SECRET]"}'
    );
    expect(at.said()).toContain("failed with [redacted:env:ONCALL_SECRET]");
});

it("redacts model keys, tool server headers and stored secrets that the config does not name", async () => {
    const at = home(
        run(
            'c.say([c.secrets.MODEL_KEY,c.secrets.TRACKER_AUTH,c.secrets.STORED_ONLY].join(" | "))'
        )
    );

    expect(await at.cli("private")).toBe(0);
    expect(at.said()).toBe(
        "[redacted:env:MODEL_KEY] | [redacted:env:TRACKER_AUTH] | [redacted:env:STORED_ONLY]"
    );
});

it("keeps a plain setting readable in a command's output: it is not a secret", async () => {
    const at = home(run('c.say("team "+team)'));

    expect(await at.cli("private")).toBe(0);
    expect(at.said()).toBe("team payments");
});

it("lists and checks a plugin without a secret that is in the name of a part", async () => {
    const at = home(
        'return h.plugin({panels:[{id:"queue-"+token,title:"Q",render:()=>h.Effect.succeed([])}]});'
    );

    await at.cli("plugin", "check");
    expect(at.said()).not.toContain("abc12");
    expect(at.said()).toContain("panels queue-[redacted:env:TOKEN]");
});

it("checks a plugin with its texts redacted for its own settings, not for an env value given to another party", async () => {
    // The plugin was handed TOKEN. The Source `oncall` is of another kind, so its value is ordinary text here.
    const at = home(
        'return h.plugin({panels:[{id:"queue-"+token+"-hunter2222",title:"Q",render:()=>h.Effect.succeed([])}]});'
    );

    await at.cli("plugin", "check");
    expect(at.said()).toContain("panels queue-[redacted:env:TOKEN]-hunter2222");
});
