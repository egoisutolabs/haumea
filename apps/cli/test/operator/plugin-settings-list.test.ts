// A plugin's settings as an operator meets them: `plugin settings <name>` lists every setting the plugin's Schema
// knows, and a mistake in `pluginSettings.<name>` is in the config-mistake list of `doctor`, with the mistakes of
// the Source settings, in the same words.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { home } from "./home.ts";

const PAGER = `export default (h) => h.configure({
    settings: h.Settings()("pager", h.Schema.Struct({
        url: h.Schema.String,
        token: h.Schema.String,
        region: h.Schema.optionalKey(h.Schema.Literals(["eu", "us"])),
        retry: h.Schema.optionalKey(h.Schema.Struct({ limit: h.Schema.Number })),
    })),
    make: () => h.plugin({}),
});`;

const withPager = async () => {
    const at = home();

    await at.run("init");
    mkdirSync(join(at.directory, "plugins"), { recursive: true });
    writeFileSync(join(at.directory, "plugins", "pager.mjs"), PAGER);
    writeFileSync(
        join(at.directory, "plugins", "plain.mjs"),
        'export default (h) => h.plugin({ name: "plain" });'
    );
    at.clear();

    return at;
};

it("lists every setting the Schema knows with its type, whether it is required and whether it is set", async () => {
    const at = await withPager();

    expect(await at.run("plugin", "settings", "pager")).toBe(0);
    expect(at.said()).toContain(
        [
            "The settings it knows:",
            "  url          a text             required  not set",
            "  token        a text             required  not set",
            '  region       one of "eu", "us"  optional  not set',
            "  retry        an object          optional  not set",
            "  retry.limit  a number           optional  not set",
        ].join("\n")
    );

    at.clear();
    expect(
        await at.run(
            "plugin",
            "set",
            "pager",
            "url=https://pager.example",
            "token=env:PAGER_TOKEN"
        )
    ).toBe(0);
    at.clear();
    await at.run("plugin", "settings", "pager");
    expect(at.said()).toMatch(/ {2}url {10}a text {13}required {2}set\n/);
    expect(at.said()).toMatch(/ {2}token {8}a text {13}required {2}set\n/);
    expect(at.said()).toMatch(/ {2}region .* optional {2}not set\n/);

    // A plugin without `haumea.configure` has no Schema to list.
    at.clear();
    await at.run("plugin", "settings", "plain");
    expect(at.said()).not.toContain("The settings it knows:");
    expect(at.said()).toContain("declares no settings");
});

it("puts a mistake in pluginSettings into doctor's config-mistake list, with the mistakes of the Source settings", async () => {
    const at = await withPager();

    await at.run("source", "add", "webhook", "ci");
    at.edit((config) => ({
        ...config,
        sources: {
            ci: { kind: "webhook", settings: { secrt: "x", thread: "t" } },
        },
        pluginSettings: {
            pager: { ur: "https://pager.example", token: "t", region: "asia" },
        },
    }));
    at.clear();

    expect(await at.run("doctor", "--offline")).toBe(1);

    const said = at.said();

    expect(said).toContain(`${at.file} has 4 mistakes:`);

    for (const line of [
        // A needed key that is misspelt is one mistake, not two.
        "`sources.ci.settings.secrt` is not a setting of a webhook Source. Did you mean `secret`, which is needed and missing?",
        "`sources.ci.settings.text` is missing: a webhook Source needs it.",
        "`pluginSettings.pager.ur` is not a setting of the plugin pager. Did you mean `url`, which is needed and missing? Its settings are: url, token, region, retry.",
        '`pluginSettings.pager.region` must be one of "eu", "us", and it is a text.',
    ])
        expect(said).toContain(line);

    // The loader's own sentence is not what a person reads for a config mistake.
    expect(said).not.toContain("did not load");
    expect(said).not.toContain("SchemaError");
});
