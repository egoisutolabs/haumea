// Owns regression checks for the plugin author's documents: that each keeps what it is for, and stays true to the
// code. Each check reads the document where its content belongs, so that the guide can stay short:
// - docs/012-plugins.md, the guide: the first steps, the first questions, the parts, how to test;
// - docs/014-plugin-reference.md, the reference: the loaded plugin's fields, host code, the rules of a helper;
// - docs/015-plugin-trust.md: the trust lock, a package for a multi-file plugin, the snapshots.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (path: string) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

const guide = read("docs/012-plugins.md");
const reference = read("docs/014-plugin-reference.md");
const trustDoc = read("docs/015-plugin-trust.md");

it("starts with seven concrete steps from a starter to a guarded call, and none of them needs a model", () => {
    const start = guide.split("## 1 What a plugin can add")[0] ?? "";
    expect(start).toContain("Start here");

    // The steps in their order: each one is a real command of the CLI.
    expect(
        [...start.matchAll(/^\d\. [^`]*`([^`]+)`/gm)].map((step) => step[1])
    ).toEqual([
        "haumea init",
        "haumea plugin new demo",
        'vi "$HAUMEA_HOME/plugins/demo.mjs"',
        "haumea plugin test",
        "haumea plugin list",
        "haumea policy tool plugin_demo_echo read",
        "haumea ask --offline",
    ]);
    expect(start).toContain("@haumea/core/testing");
    expect(start).toContain('you> call plugin_demo_echo {"text": "hello"}');
    expect(start).toContain("haumea [result]> plugin_demo_echo answered [1]:");
});

it("answers the first questions of an author where the first tool is shown: tiers, Schema forms and the words of messages", () => {
    const first = guide.split("### 1.1 ")[0] ?? "";

    for (const heading of [
        "#### The four tiers",
        "#### Schema cheat sheet",
        "#### Words you will meet",
    ])
        expect(first).toContain(heading);

    for (const tier of ["read", "auto", "confirm", "deny"])
        expect(first).toMatch(new RegExp(`^\\| \`${tier}\` +\\|`, "m"));

    for (const word of [
        "`Effect<A, E, R>`",
        "`Schema.Json`",
        "`SchemaError(...)`",
    ])
        expect(first).toContain(word);
});

it("says where a home plugin's test goes and how to run it, and how to test each part", () => {
    const testing =
        guide.split("## 6 Test a plugin")[1]?.split("### 6.1")[0] ?? "";

    for (const text of [
        "<plugin>.test.mjs",
        "haumea plugin test",
        '"node:test"',
        "effectTest",
        "it.effect",
        "renderPanel(plugin, id)",
        "readStatus(plugin)",
        "plugin.notes",
        "plugin.skills",
        "haumea ask --offline",
    ])
        expect(testing).toContain(text);
});

it("lists every author part in the guide and every loaded part in the reference", () => {
    const table = guide.split("A plugin is one module.")[0] ?? "";

    for (const part of [
        "Source",
        "Tool",
        "Hook",
        "Command",
        "Notes",
        "Skills",
        "Agents",
        "Models",
        "Panels",
        "Status",
        "Start",
        "api",
        "haumea.configure",
    ])
        expect(table).toContain(part);
    const loaded = reference.split("| `LoadedPlugin`")[1]?.split("\n")[0] ?? "";

    for (const field of [
        "name",
        "origin",
        "sources",
        "tools",
        "hooks",
        "commands",
        "notes",
        "skills",
        "agents",
        "models",
        "panels",
        "statuses",
        "hosts",
        "settingsPending",
    ])
        expect(loaded).toContain(`\`${field}\``);
});

it.each([
    ["the guide", guide],
    ["the reference", reference],
    ["the trust document", trustDoc],
])("numbers every section of %s in order", (_name, document) => {
    const counts = [0, 0];

    // A heading inside a fenced example is not a section.
    const prose = document.replaceAll(/^```[\s\S]*?^```$/gm, "");

    for (const heading of prose.matchAll(/^(#{2,3}) (.+)$/gm)) {
        const depth = heading[1]?.length === 2 ? 0 : 1;
        const title = heading[2] ?? "";

        // The two sections before the numbered ones: what of Effect a plugin needs, and the first ten minutes.
        if (
            title === "Start here" ||
            title === "Effect in ten minutes, for a plugin author"
        )
            continue;
        counts[depth] = (counts[depth] ?? 0) + 1;

        if (depth === 0) counts[1] = 0;

        const number =
            depth === 0 ? `${counts[0]}` : `${counts[0]}.${counts[1]}`;

        expect(title.startsWith(`${number} `), title).toBe(true);
    }
});

it("explains discovery identity beside raw loading in the reference, and uses the testing entry", () => {
    const loading =
        reference
            .split("## 15 Loading plugins from host code")[1]
            ?.split("For host code,")[1] ?? "";

    // The guide keeps the old heading and points here, so a link to it still resolves.
    expect(guide).toMatch(
        /### 7\.4 Loading plugins from host code\n\nMoved to \[014\]\(014-plugin-reference\.md\), section 15/
    );
    expect(loading).toContain("pluginFiles(");
    expect(loading).toContain("do not copy");
    expect(loading).toContain("@haumea/core/testing");
});

it("uses a real delegate call and separates reading guidance from enforcement", () => {
    expect(guide).toContain(
        'haumea_delegate({ agent: "status-reader", brief: "Check checkout." })'
    );

    // The rule itself is the reference's: a helper kind narrows tools, and no tier is filtered.
    const helpers =
        reference.split("## 5 Named helper agents")[1]?.split("\n## ")[0] ?? "";

    expect(helpers).toContain("haumea_delegate({ agent:");
    expect(helpers).toContain("does not filter tools by tier");
    expect(helpers).toContain("do not delegate a change that needs approval");
});

it("gives a package migration and states snapshot cleanup limits", () => {
    const trust =
        trustDoc.split("## 3 Move a multi-file plugin into a package")[1] ?? "";

    // The guide says in short what a plugin is trusted with, and points to the trust document for the rest.
    const short =
        guide
            .split("## 7 What a plugin is trusted with")[1]
            ?.split("\n## ")[0] ?? "";

    expect(short).toContain("(015-plugin-trust.md)");
    expect(short.split(/\s+/).length).toBeLessThan(400);
    expect(trust).toContain('"exports": "./index.mjs"');
    expect(trust).toContain("helpers.mjs");
    expect(trust.includes("npm install --save-exact ./local/rota")).toBe(false);
    expect(trust).toContain("cleanup");
    expect(
        trust.includes("currently retain snapshots at `state/.plugin-<random>")
    ).toBe(false);
});

it("defines the new reader terms with naming boundaries", () => {
    const glossary = read("GLOSSARY.md");

    for (const term of [
        "Skill",
        "Helper agent kind",
        "Panel",
        "Reconcile",
        "Trust lock",
        "Activity feed",
    ])
        expect(glossary).toMatch(
            new RegExp(`\\*\\*${term}\\*\\*: [^\\n]+_Avoid_:`)
        );
});
