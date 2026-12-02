// `haumea plugin check` renders each panel and reads the status once: a wrong document is found before the
// dashboard shows "Panel failed.", and a panel that only needs the serving process does not fail the check.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { command } from "../../src/cli/main.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = (plugins: Readonly<Record<string, string>>) => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-check-display-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: file },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    fs.mkdirSync(join(dir, "plugins"));
    writeSetup(file, {});

    for (const [name, text] of Object.entries(plugins))
        fs.writeFileSync(join(dir, "plugins", name), text);

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return {
        said,
        cli: (...words: Array<string>) => command(context, words),
    };
};

it("fails on a panel block of a kind that does not exist, with the place, and still lists the plugin", async () => {
    const at = home({
        "charts.mjs": `export default h => h.plugin({ name: "charts", panels: [
            { id: "ok", title: "Fine", render: () => h.Effect.sync(() => [{ kind: "text", text: "Ready." }] )},
            { id: "load", title: "Load", render: () => h.Effect.sync(() => [{ kind: "text", text: "a" }, { kind: "chart", text: "x" }] )},
        ] });`,
        "rows.mjs": `export default h => h.plugin({ name: "rows", status: () => h.Effect.sync(() => [{ label: "Depth", value: 3 }] )});`,
    });

    expect(await at.cli("plugin", "check")).toBe(1);

    const output = at.said.join("\n");

    expect(output).toMatch(
        /failed .*charts\.mjs: The panel "load" of the plugin charts is not valid: block \[1\] has the kind "chart", which does not exist\. Use text, rows, table, meter, link or frame\./
    );
    expect(output).toMatch(
        /failed .*rows\.mjs: The status of the plugin rows is not valid: status must answer a list of rows/
    );
    // The plugins load together: the parts are fine, only what they would show is wrong.
    expect(output).toMatch(/ok enabled plugins: .*charts: panels ok, load/);
    expect(output).not.toMatch(/SchemaError|readonly "kind"/);
});

it("notes a render that throws or does not answer, and passes: the panel may need the serving process", async () => {
    const at = home({
        "live.mjs": `let client; export default h => h.plugin({ name: "live",
            start: h.Effect.sync(() => { client = { depth: () => "3" }; }),
            status: () => h.Effect.sync(() => [{ label: "Depth", value: client.depth() }]),
            panels: [
                { id: "queue", title: "Queue", render: () => h.Effect.sync(() => [{ kind: "text", text: client.depth() }] )},
                { id: "slow", title: "Slow", render: () => h.Effect.never},
            ] });`,
    });

    expect(await at.cli("plugin", "check")).toBe(0);

    const output = at.said.join("\n");

    expect(output).toMatch(
        /ok .*live\.mjs: live: panels queue, slow; status; start; note: The panel "queue" of the plugin live could not render: TypeError: Cannot read properties of undefined/
    );
    expect(output).toContain(
        'note: The panel "slow" of the plugin live could not render: Error: Deadline passed after 2 seconds.'
    );
    expect(output).toContain(
        "note: The status of the plugin live could not render:"
    );
});

it("says in `plugin list` which command shows the parts of a plugin that reads settings", async () => {
    const at = home({
        "rota.mjs": `export default h => h.configure({ settings: h.Settings()("rota", h.Schema.Struct({ team: h.Schema.String })),
            make: ({ team }) => ({ notes: team }) });`,
    });

    expect(await at.cli("plugin", "list")).toBe(0);
    expect(at.said.join("\n")).toMatch(
        /rota: parts need settings; run `haumea plugin check` to see them \[.*rota\.mjs\]/
    );
});
