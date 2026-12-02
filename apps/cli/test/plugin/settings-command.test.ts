// `haumea plugin set`, `unset` and `settings`: a plugin's settings are written without editing the config by
// hand, a secret is never written as a value, and the plugin's own settings check an entry before it is written.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { command } from "../../src/cli/main.ts";
import { readSetup, writeSetup } from "../../src/cli/setup-file.ts";

const PAGER = `export default h => h.configure({
    settings: h.Settings()("pager", h.Schema.Struct({
        url: h.Schema.String,
        token: h.Schema.String,
        retry: h.Schema.optionalKey(h.Schema.Struct({ limit: h.Schema.Number })),
    })),
    make: () => h.plugin({}),
});`;

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-plugin-set-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    fs.mkdirSync(join(dir, "plugins"));
    fs.writeFileSync(join(dir, "plugins", "pager.mjs"), PAGER);
    fs.writeFileSync(
        join(dir, "plugins", "plain.mjs"),
        'export default h => h.plugin({ name: "plain" });'
    );
    fs.writeFileSync(join(dir, ".env"), "PAGER_TOKEN=t0ken\n");
    writeSetup(file, {});
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        dir,
        file,
        said,
        text: () => said.join("\n"),
        settings: () => readSetup(file)?.["pluginSettings"],
        cli: (...words: Array<string>) => command(context, words),
    };
};

it("writes settings with nested keys, numbers and a secret reference, after the plugin's own check", async () => {
    const at = home();

    expect(
        await at.cli(
            "plugin",
            "set",
            "pager",
            "url=https://pager.example",
            "token=env:PAGER_TOKEN",
            "retry.limit=3"
        ),
        at.text()
    ).toBe(0);
    expect(at.settings()).toEqual({
        pager: {
            url: "https://pager.example",
            token: "env:PAGER_TOKEN",
            retry: { limit: 3 },
        },
    });
    expect(at.text()).toContain(
        `Wrote 3 settings of the plugin pager to ${at.file}: url, token, retry.limit. A haumea that runs reads them at its next start.`
    );
    expect(at.text()).toContain("The plugin pager takes these settings.");
});

it("refuses a plain value for a key that names a secret, and writes nothing", async () => {
    const at = home();

    expect(
        await at.cli("plugin", "set", "pager", "url=https://p", "token=t0ken")
    ).toBe(1);
    expect(at.text()).toBe(
        "`token` looks like a secret, and a secret is not written into the config. Store it with `haumea secret set NAME` and give `token=env:NAME`. Nothing was written."
    );
    expect(at.settings()).toBeUndefined();
});

it("refuses an entry the plugin's settings do not take, with every fault, and writes nothing", async () => {
    const at = home();

    expect(
        await at.cli(
            "plugin",
            "set",
            "pager",
            "ur=https://p",
            "retry.limit=many"
        )
    ).toBe(1);
    expect(at.text()).toContain(
        "Not written: the plugin pager does not take these settings."
    );
    expect(at.text()).toContain("`ur` is not");
    expect(at.text()).toContain("`url` is missing.");
    expect(at.text()).toContain("`token` is missing.");
    expect(at.text()).toContain("`retry.limit`");
    expect(at.settings()).toBeUndefined();
});

it("writes a reference to a secret that is not stored yet, and says how to store it", async () => {
    const at = home();

    expect(
        await at.cli(
            "plugin",
            "set",
            "pager",
            "url=https://p",
            "token=env:NEW_TOKEN"
        )
    ).toBe(0);
    expect(at.text()).toContain(
        "The secret NEW_TOKEN has no value yet: haumea secret set NEW_TOKEN"
    );
    expect(at.settings()).toMatchObject({ pager: { token: "env:NEW_TOKEN" } });

    // The other settings are still checked while the secret has no value.
    at.said.length = 0;
    expect(
        await at.cli(
            "plugin",
            "set",
            "pager",
            "ur=https://p",
            "token=env:NEWER"
        )
    ).toBe(1);
    expect(at.text()).toContain("`ur` is not a setting of this plugin.");
    expect(at.settings()).toMatchObject({ pager: { token: "env:NEW_TOKEN" } });
});

it("removes one setting, the empty object it leaves, and the entry when nothing is left", async () => {
    const at = home();

    await at.cli(
        "plugin",
        "set",
        "pager",
        "url=https://p",
        "token=env:PAGER_TOKEN",
        "retry.limit=3"
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "unset", "pager", "retry.limit")).toBe(0);
    expect(at.settings()).toEqual({
        pager: { url: "https://p", token: "env:PAGER_TOKEN" },
    });
    expect(at.text()).toContain(
        "Removed the setting `retry.limit` of the plugin pager"
    );

    // A setting the plugin needs cannot be removed alone: the entry would not load.
    at.said.length = 0;
    expect(await at.cli("plugin", "unset", "pager", "url")).toBe(1);
    expect(at.text()).toContain("`url` is missing.");
    at.said.length = 0;
    expect(await at.cli("plugin", "unset", "pager", "nope")).toBe(1);
    expect(at.text()).toBe(
        "The plugin pager has no setting `nope`. Its settings: url, token."
    );
});

it("shows the settings with secrets as references, whether each secret is set, and what the plugin lacks", async () => {
    const at = home();

    writeSetup(at.file, {
        pluginSettings: {
            pager: { token: "env:PAGER_TOKEN", apiKey: "plain-value" },
        },
    });
    expect(await at.cli("plugin", "settings", "pager")).toBe(0);
    expect(at.text()).toContain('"token": "env:PAGER_TOKEN"');
    expect(at.text()).toContain("secret PAGER_TOKEN: set");
    expect(at.text()).not.toContain("plain-value");
    expect(at.text()).not.toContain("t0ken");
    expect(at.text()).toContain(
        "The plugin pager does not take these settings:"
    );
    expect(at.text()).toContain("`url` is missing.");
    expect(at.text()).toContain("haumea plugin set pager key=value");
});

it("names the plugins for a name it does not know, and notes a plugin that declares no settings", async () => {
    const at = home();

    expect(await at.cli("plugin", "set", "pagr", "url=x")).toBe(1);
    expect(at.text()).toBe(
        "No plugin pagr. Did you mean `haumea plugin set pager`? The plugins of this setup: pager, plain."
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "set", "plain", "color=blue")).toBe(0);
    expect(at.text()).toContain(
        "Note: the plugin plain declares no settings (it does not use `haumea.configure`), so it does not read this entry."
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "set", "pager")).toBe(1);
    expect(at.text()).toContain("haumea plugin set <name> key=value");
});

it("refuses a key under a setting that is no object, and a word that is not key=value", async () => {
    const at = home();

    await at.cli(
        "plugin",
        "set",
        "pager",
        "url=https://p",
        "token=env:PAGER_TOKEN"
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "set", "pager", "url.host=p")).toBe(1);
    expect(at.text()).toBe(
        "`pluginSettings.pager.url` is not an object, so it cannot hold `host`."
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "set", "pager", "retry")).toBe(1);
    expect(at.text()).toContain('"retry" is not key=value.');
    at.said.length = 0;
    expect(await at.cli("plugin", "set", "pager", "=3")).toBe(1);
    expect(at.text()).toContain('"=3" is not key=value.');
    expect(at.settings()).toEqual({
        pager: { url: "https://p", token: "env:PAGER_TOKEN" },
    });
});

it("writes a value as JSON when it is JSON and as text when it is not, and keeps `=` in a value", async () => {
    const at = home();

    expect(
        await at.cli(
            "plugin",
            "set",
            "plain",
            "quiet=true",
            'rotas=["a","b"]',
            "query=team=ops"
        )
    ).toBe(0);
    expect(at.settings()).toEqual({
        plain: { quiet: true, rotas: ["a", "b"], query: "team=ops" },
    });
    at.said.length = 0;
    expect(await at.cli("plugin", "set", "plain", "quiet=false")).toBe(0);
    expect(at.text()).toContain(
        `Wrote the setting of the plugin plain to ${at.file}: quiet.`
    );
});

it("takes an optional secret reference for a key that names a secret", async () => {
    const at = home();

    expect(
        await at.cli(
            "plugin",
            "set",
            "pager",
            "url=https://p",
            "token=env?:PAGER_TOKEN"
        ),
        at.text()
    ).toBe(0);
    expect(at.settings()).toMatchObject({
        pager: { token: "env?:PAGER_TOKEN" },
    });
});

it("says that a plugin has no setting to remove when it has no entry, and writes nothing", async () => {
    const at = home();

    expect(await at.cli("plugin", "unset", "pager", "retry.limit")).toBe(1);
    expect(at.text()).toBe(
        "The plugin pager has no setting `retry.limit`. Its settings: none."
    );
    expect(at.settings()).toBeUndefined();
    at.said.length = 0;
    // A key under a setting that is no object is not there either.
    await at.cli("plugin", "set", "plain", "color=blue");
    at.said.length = 0;
    expect(await at.cli("plugin", "unset", "plain", "color.shade")).toBe(1);
    expect(at.text()).toBe(
        "`pluginSettings.plain.color` is not an object, so it cannot hold `shade`."
    );
    expect(at.settings()).toEqual({ plain: { color: "blue" } });
});

it("removes the whole `pluginSettings` when the last setting of the last plugin goes", async () => {
    const at = home();

    await at.cli("plugin", "set", "plain", "color=blue");
    at.said.length = 0;
    expect(await at.cli("plugin", "unset", "plain", "color")).toBe(0);
    expect(readSetup(at.file)).toEqual({});
    expect(at.text()).toContain(
        `Removed the setting \`color\` of the plugin plain from ${at.file}.`
    );
    expect(at.text()).not.toContain("Note:");
});

it("shows a plugin with no entry, a secret that is not stored, and settings the plugin takes", async () => {
    const at = home();

    expect(await at.cli("plugin", "settings", "pager")).toBe(0);
    expect(at.text()).toContain(
        "The plugin pager has no settings in the config (`pluginSettings.pager`)."
    );
    // Its needed settings are missing, and that is said.
    expect(at.text()).toContain("`url` is missing.");

    at.said.length = 0;
    expect(await at.cli("plugin", "settings", "plain")).toBe(0);
    expect(at.text()).toBe(
        [
            "The plugin plain has no settings in the config (`pluginSettings.plain`).",
            "The plugin plain declares no settings (it does not use `haumea.configure`).",
            "Change one: haumea plugin set plain key=value. Remove one: haumea plugin unset plain key.",
        ].join("\n")
    );

    await at.cli(
        "plugin",
        "set",
        "pager",
        "url=https://p",
        "token=env:NEW_TOKEN",
        "retry.limit=3"
    );
    at.said.length = 0;
    expect(await at.cli("plugin", "settings", "pager")).toBe(0);
    expect(at.text()).toContain(
        "  secret NEW_TOKEN: not set (haumea secret set NEW_TOKEN)"
    );
    expect(at.text()).toContain('"limit": 3');
    expect(at.text()).toContain("The plugin pager takes these settings.");
    expect(at.text()).not.toContain("does not take");
});

it("shows how each command is written when the plugin or the key is not said", async () => {
    const at = home();

    for (const action of ["set", "unset", "settings"]) {
        at.said.length = 0;
        expect(await at.cli("plugin", action)).toBe(1);
        expect(at.text()).toContain("Say which plugin.");
    }

    at.said.length = 0;
    expect(await at.cli("plugin", "unset", "pager")).toBe(1);
    expect(at.text()).toContain("haumea plugin unset <name> <key>");
    at.said.length = 0;
    expect(await at.cli("plugin", "unset", "pager", "url", "token")).toBe(1);
    expect(at.text()).toContain("haumea plugin unset <name> <key>");
    at.said.length = 0;
    expect(await at.cli("plugin", "settings", "pager", "url")).toBe(1);
    expect(at.text()).toContain("haumea plugin settings <name>");
});
