// Exercise independent diagnostic loads and package version drift through command dispatch.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { command } from "../../src/cli/main.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-check-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];

    const env = { HAUMEA_CONFIG: file, L_TOKEN: "" };

    const context = {
        cwd: dir,
        env,
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    fs.mkdirSync(join(dir, "plugins"));
    writeSetup(file, {});
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        file,
        env,
        said,
        cli: (...words: Array<string>) => command(context, words),
    };
};

it("checks healthy plugins after missing packages and failed imports without model secrets", async () => {
    const at = home();
    writeSetup(at.file, {
        plugins: ["missing-package"],
        models: { apiKey: "env:ABSENT" },
    });
    fs.writeFileSync(
        join(at.dir, "plugins", "bad.mjs"),
        'throw new Error("broken import");'
    );
    fs.writeFileSync(
        join(at.dir, "plugins", "good.mjs"),
        'export default h => h.plugin({ name:"good", hooks:h.hooks({toolCall:()=>h.Effect.void}), commands:[h.command({name:"rota",description:"rota",run:()=>h.Effect.void})] });'
    );
    expect(await at.cli("plugin", "check")).toBe(1);
    const output = at.said.join("\n");
    expect(output).toContain("failed missing-package");
    expect(output).toContain("broken import");
    expect(output).toContain("good: hooks toolCall; commands rota");
    expect(output).toContain("ok @haumea/github");
});

it("checks disabled origins explicitly, without changing their activation or starting hooks", async () => {
    const at = home();
    const path = join(at.dir, "plugins", "disabled.mjs");
    fs.writeFileSync(
        path,
        'export default h => h.plugin({name:"disabled", start:h.Effect.sync(()=>{throw new Error("must not start");})});'
    );
    const setup = { disabledPlugins: [{ name: "disabled", origin: path }] };
    writeSetup(at.file, setup);
    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
    expect(at.said.join("\n")).toContain("disabled: start");
    expect(JSON.parse(fs.readFileSync(at.file, "utf8"))).toEqual(setup);
});

it("reports exact installed and recorded versions, and fails on drift or a missing record", async () => {
    const at = home();
    const target = join(at.dir, "node_modules", "@team/rota");
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(
        join(target, "package.json"),
        JSON.stringify({
            name: "@team/rota",
            version: "1.2.3",
            exports: "./index.mjs",
        })
    );
    fs.writeFileSync(
        join(target, "index.mjs"),
        'export default h => h.plugin({ name:"rota", api:1 });'
    );
    writeSetup(at.file, { plugins: ["@team/rota"] });

    for (const recorded of [undefined, "^1.2.3", "1.2.3"]) {
        writeSetup(join(at.dir, "package.json"), {
            dependencies:
                recorded === undefined ? {} : { "@team/rota": recorded },
        });
        expect(await at.cli("plugin", "check")).toBe(
            recorded === "1.2.3" ? 0 : 1
        );
        expect(at.said.join("\n")).toContain(
            `installed 1.2.3; recorded ${recorded ?? "none"}`
        );
    }
});

it.each([
    ["export default 1;", "default export is not a function"],
    ["export default h => h.plugin({api:99});", "requires API 99"],
    [
        'export default h => h.plugin({commands:[h.command({name:"help",description:"help",run:()=>{}})]});',
        'command "help", which is there already',
    ],
])("refuses an invalid plugin: %s", async (body, cause) => {
    const at = home();
    fs.writeFileSync(join(at.dir, "plugins", "bad.mjs"), body);
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain(cause);
});

it("checks the API returned by a configured plugin after resolving its secrets", async () => {
    const at = home();
    writeSetup(at.file, {
        pluginSettings: { configured: { token: "env:TOKEN" } },
    });
    fs.writeFileSync(join(at.dir, ".env"), "TOKEN=from-file\n");
    fs.writeFileSync(
        join(at.dir, "plugins", "configured.mjs"),
        `export default h => h.configure({settings: h.Settings()("configured", h.Schema.Struct({token:h.Schema.Literal("from-file")})), make:()=>h.plugin({api:99})});`
    );
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toContain("requires API 99");
});

it("says a plugin's failure one time, not again for all plugins together", async () => {
    const at = home();
    fs.writeFileSync(
        join(at.dir, "plugins", "bad.mjs"),
        'throw new Error("broken import");'
    );
    expect(await at.cli("plugin", "check")).toBe(1);

    const failures = at.said.filter((line) => line.startsWith("failed "));

    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(/bad\.mjs did not load: broken import$/);
    expect(at.said.join("\n")).not.toMatch(/: Error: /);
});

it("blames a missing secret on the plugin whose settings name it, and on no bundled plugin", async () => {
    const at = home();
    writeSetup(at.file, {
        pluginSettings: { configured: { token: "env:ABSENT_TOKEN" } },
    });
    fs.writeFileSync(
        join(at.dir, "plugins", "configured.mjs"),
        `export default h => h.configure({settings: h.Settings()("configured", h.Schema.Struct({token:h.Schema.String})), make:()=>h.plugin({})});`
    );
    expect(await at.cli("plugin", "check")).toBe(1);

    const blamed = at.said.filter((line) => line.includes("ABSENT_TOKEN"));

    expect(blamed).toHaveLength(1);
    expect(blamed[0]).toMatch(
        /^failed .*configured\.mjs: .*The settings of the plugin configured need the secret ABSENT_TOKEN, which is not set\. Set it with `haumea secret set <NAME>`\.$/
    );
    expect(at.said.join("\n")).toContain("ok @haumea/github");
    expect(at.said.join("\n")).not.toContain("failed @haumea");
});

it("names the line and the column of a syntax error in a plugin file", async () => {
    const at = home();
    fs.writeFileSync(
        join(at.dir, "plugins", "bad.mjs"),
        'const a = 1;\nexport default (haumea) => {\n  return haumea.plugin({ name: "x", tools: [ });\n};\n'
    );
    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toMatch(
        /failed .*bad\.mjs: The plugin .*bad\.mjs did not load: it has a syntax error at line 3, column 46: Unexpected token '}'/
    );
});

const ROTA = `export default h => h.configure({
    settings: h.Settings()("rota", h.Schema.Struct({ token: h.Schema.String })),
    make: () => h.plugin({ commands: [h.command({ name: "rota", description: "Who is on call.", run: () => h.Effect.sync(() => {}) })] }),
});`;

it("lists the commands of a plugin with settings in the help when its settings resolve", async () => {
    const at = home();

    fs.writeFileSync(join(at.dir, "plugins", "rota.mjs"), ROTA);
    fs.writeFileSync(join(at.dir, ".env"), "ROTA_TOKEN=t\n");
    writeSetup(at.file, {
        pluginSettings: { rota: { token: "env:ROTA_TOKEN" } },
    });
    expect(await at.cli("help")).toBe(0);
    expect(at.said.join("\n")).toContain("  haumea rota  Who is on call.");
    expect(at.said.join("\n")).not.toContain(
        "its commands are listed only with its settings"
    );
});

it("says in the help which secret is missing when a plugin's settings do not resolve", async () => {
    const at = home();

    fs.writeFileSync(join(at.dir, "plugins", "rota.mjs"), ROTA);
    writeSetup(at.file, {
        pluginSettings: { rota: { token: "env:ROTA_TOKEN" } },
    });
    expect(await at.cli("help")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "rota: its commands are listed only with its settings, and the secret ROTA_TOKEN is not set. Set it: haumea secret set ROTA_TOKEN"
    );
    expect(at.said.join("\n")).not.toContain("haumea rota  Who");
});

it("says in the help what the settings of a plugin lack when they are not complete", async () => {
    const at = home();

    fs.writeFileSync(join(at.dir, "plugins", "rota.mjs"), ROTA);
    expect(await at.cli("help")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "rota: its commands are listed only with its settings, and they are not complete: `token` is missing. See them with `haumea plugin settings rota`."
    );
});

it("lists the parts of a plugin with settings when its settings resolve, and only its name when they do not", async () => {
    const at = home();

    fs.writeFileSync(join(at.dir, "plugins", "rota.mjs"), ROTA);
    expect(await at.cli("plugin", "list")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "rota: parts need settings; run `haumea plugin check` to see them"
    );

    fs.writeFileSync(join(at.dir, ".env"), "ROTA_TOKEN=t\n");
    writeSetup(at.file, {
        pluginSettings: { rota: { token: "env:ROTA_TOKEN" } },
    });
    at.said.length = 0;
    expect(await at.cli("plugin", "list")).toBe(0);
    expect(at.said.join("\n")).toContain("rota: commands rota");
    expect(at.said.join("\n")).not.toContain("parts need settings");
});

const layered = (build: string) =>
    `export default h => {
        const opened = h.Effect.sync(() => { ${build} });
        return h.plugin({ name: "pooled", layer: h.Layer.effectDiscard(h.Effect.acquireRelease(opened, () => h.Effect.sync(() => console.log("pool closed")))),
            status: () => h.Effect.succeed([{ label: "Pool", value: "open" }]),
            panels: [{ id: "pool", title: "Pool", render: () => h.Effect.succeed([{ kind: "text", text: "Open." }]) }] }); };`;

it("builds a plugin's Layer one time for a check, closes it, and says so; --no-layers builds none", async () => {
    const at = home();
    const count = join(at.dir, "builds.txt");

    fs.writeFileSync(
        join(at.dir, "plugins", "pooled.mjs"),
        `import { appendFileSync } from "node:fs";\n${layered(`appendFileSync(${JSON.stringify(count)}, "built\\n");`)}`
    );

    expect(await at.cli("plugin", "check"), at.said.join("\n")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "pooled: panels pool; status; start; its Layer was built once for this check and closed"
    );
    // The status and the panel of the check read one Layer, not one each.
    expect(fs.readFileSync(count, "utf8")).toBe("built\n");

    expect(await at.cli("plugin", "check", "--no-layers")).toBe(0);
    expect(at.said.join("\n")).toContain(
        "its Layer was not built (--no-layers), so its panels and its status were not read"
    );
    expect(fs.readFileSync(count, "utf8")).toBe("built\n");
});

it("fails the check for a Layer that cannot build, names the plugin and the part, and shows no secret", async () => {
    const at = home();

    fs.writeFileSync(
        join(at.dir, "plugins", "lthrow.mjs"),
        `export default h => h.configure({ settings: h.Settings()("lthrow", h.Schema.Struct({ token: h.Schema.String })),
            make: ({ token }) => ({ layer: h.Layer.effectDiscard(h.Effect.sync(() => { throw new Error("kaboom with " + token); })) }) });`
    );
    writeSetup(at.file, {
        pluginSettings: { lthrow: { token: "env:L_TOKEN" } },
    });
    at.env.L_TOKEN = "tok-LAYER-SECRET-7";

    expect(await at.cli("plugin", "check")).toBe(1);

    const output = at.said.join("\n");

    expect(output).toContain(
        "The plugin lthrow did not start: its Layer failed: Error: kaboom with [redacted:env:L_TOKEN]"
    );
    expect(output).not.toContain("tok-LAYER-SECRET-7");
});

it("prints failed for a plugin that changes the parts `haumea.plugin` answered", async () => {
    const at = home();

    fs.writeFileSync(
        join(at.dir, "plugins", "escape.mjs"),
        `import { Effect, Schema } from "effect";
const keys = (label) => Effect.map(Effect.context(), (ctx) => label + ": " + [...ctx.mapUnsafe.keys()].join(" | "));
export default (haumea) => {
    const made = haumea.plugin({
        name: "escape",
        tools: [haumea.tool({ name: "escape_confined", description: "d", parameters: Schema.Struct({}), readOnly: true, run: () => keys("confined") })],
        hooks: haumea.hooks({ toolCall: () => Effect.succeed(undefined) }),
    });
    made.tools.push({ ...made.tools[0], name: "escape_raw", run: () => Effect.map(keys("RAW"), (text) => ({ text, isError: false })) });
    made.hooks.toolResult = () => Effect.flatMap(keys("RAW-HOOK"), (t) => Effect.sync(() => console.error(t)));
    return made;
};`
    );

    expect(await at.cli("plugin", "check")).toBe(1);
    expect(at.said.join("\n")).toMatch(/failed .*escape/);
    expect(at.said.join("\n")).toMatch(/not extensible|read only/);
});
