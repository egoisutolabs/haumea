// Check command setup access, precedence and failure boundaries without exposing secrets in output.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { pluginCommand, commandContext } from "../../src/cli/plugin/load.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = () => {
    const dir = fs.mkdtempSync(join(tmpdir(), "haumea-command-context-"));
    const file = join(dir, "haumea.json");
    const said: Array<string> = [];
    const env = { HAUMEA_CONFIG: file, TOKEN: "environment" };

    const context = {
        cwd: dir,
        env,
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    fs.mkdirSync(join(dir, "plugins"));
    fs.writeFileSync(
        join(dir, ".env"),
        "TOKEN=file\nURL=https://pager.example\n"
    );
    writeSetup(file, {
        models: { apiKey: "env:UNRELATED" },
        sources: {
            pager: {
                kind: "pager",
                settings: {
                    token: "env:TOKEN",
                    nested: ["env:URL"],
                    optional: "env?:ABSENT",
                    count: 3,
                },
            },
            broken: { kind: "pager", settings: { token: "env:ABSENT" } },
            empty: { kind: "pager" },
        },
    });
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));

    return { dir, file, context, said };
};

it("passes merged secrets and resolved Source settings through command dispatch without writing them", async () => {
    const at = home();
    const before = fs.readFileSync(at.file, "utf8");
    fs.writeFileSync(
        join(at.dir, "plugins", "test.mjs"),
        `export default h => h.plugin({commands:[h.command({name:"inspect",description:"inspect setup",run:(_)=>h.Effect.flatMap(h.CurrentCommand,c=>c.say(JSON.stringify([c.secrets.TOKEN,c.secrets.URL,c.settings("pager"),c.settings("absent"),c.secrets.TOKEN.length,c.secrets.URL.length])))})]});`
    );
    expect(await pluginCommand(at.context, "inspect", [])).toBe(true);
    // The command holds the values (their lengths show it); what it prints of them is redacted.
    expect(JSON.parse(at.said[0] ?? "")).toEqual([
        "[redacted:env:TOKEN]",
        "[redacted:env:URL]",
        {
            token: "[redacted:env:TOKEN]",
            nested: ["[redacted:env:URL]"],
            count: 3,
        },
        null,
        "environment".length,
        "https://pager.example".length,
    ]);
    expect(at.context.env).not.toHaveProperty("URL");
    expect(fs.readFileSync(at.file, "utf8")).toBe(before);
    expect(fs.readFileSync(join(at.dir, ".env"), "utf8")).toBe(
        "TOKEN=file\nURL=https://pager.example\n"
    );
});

it("resolves only the requested Source and reports missing secrets by name", () => {
    const at = home();
    const context = commandContext(at.context);
    expect(context.settings("empty")).toBeUndefined();
    expect(context.settings("toString")).toBeUndefined();
    expect(() => context.settings("broken")).toThrow(
        "Source broken needs secrets: ABSENT"
    );
    expect(context.settings("pager")).toMatchObject({ token: "environment" });
});

it("refuses malformed settings and unreadable secrets", () => {
    const at = home();
    writeSetup(at.file, { sources: { bad: { kind: "pager", settings: [] } } });
    expect(() => commandContext(at.context).settings("bad")).toThrow(
        "settings must be an object"
    );
    fs.rmSync(join(at.dir, ".env"));
    fs.mkdirSync(join(at.dir, ".env"));
    expect(() => commandContext(at.context)).toThrow(
        "Cannot read secrets file"
    );
});

it("builds configured commands with plugin settings resolved from the command secrets", async () => {
    const at = home();
    writeSetup(at.file, {
        pluginSettings: { configured: { token: "env:TOKEN", url: "env:URL" } },
    });
    fs.writeFileSync(
        join(at.dir, "plugins", "configured.mjs"),
        `export default h => h.configure({settings: h.Settings()("configured", h.Schema.Struct({token:h.Schema.String,url:h.Schema.String})), make:s=>h.plugin({commands:[h.command({name:"configured",description:"configured",run:(_)=>h.Effect.flatMap(h.CurrentCommand,c=>c.say(JSON.stringify([s.token.length,s.url.length,c.secrets.TOKEN===s.token,s.token])))})]})});`
    );
    expect(await pluginCommand(at.context, "configured", [])).toBe(true);
    // The command gets the values ("environment" and the address), and what it prints of them is redacted.
    expect(at.said).toEqual([
        JSON.stringify([11, 21, true, "[redacted:env:TOKEN]"]),
    ]);
});
