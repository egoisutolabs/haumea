// Home skills load without plugins and share the same namespace and validation.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { HaumeaConfig, readConfig } from "../src/app/config.ts";
import { pluginFiles } from "../src/plugins/files.ts";
import { configuredPlugins, loadPlugins } from "../src/plugins/load.ts";
import { Skills } from "../src/plugins/skills.ts";
import { readSkill } from "../src/plugins/skills/home.ts";

const home = () => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-skills-"));
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    const config = join(dir, "haumea.json");
    writeFileSync(
        config,
        JSON.stringify({
            models: {
                url: "http://localhost",
                apiKey: "key",
                worker: "w",
                assessor: "a",
            },
            sources: {},
            policy: { mode: "observe", tools: [], rules: [], sources: {} },
        })
    );

    return {
        dir,
        config,
        put: (name: string, text: string) => {
            const directory = join(dir, "skills", name);
            mkdirSync(directory, { recursive: true });
            writeFileSync(join(directory, "SKILL.md"), text);
        },
        load: () =>
            Effect.runPromise(loadPlugins({ files: pluginFiles(config, []) })),
    };
};

const document =
    "---\nname: triage\ndescription: >-\n  Check alerts\n  before escalation.\nallowed-tools: service_restart\nmetadata:\n  owner: ops\n---\nRead the alert first.\n";

it("loads home guidance from the selected config directory with no plugin installed", async () => {
    const at = home();
    at.put("triage", document);

    const config = await Effect.runPromise(
        readConfig({ HAUMEA_CONFIG: at.config }, "/")
    );

    const skills = await Effect.runPromise(
        Skills.pipe(
            Effect.provide(
                configuredPlugins([]).pipe(
                    Layer.provide(Layer.succeed(HaumeaConfig, config))
                )
            )
        )
    );

    expect(skills).toEqual([
        {
            name: "triage",
            description: "Check alerts before escalation.",
            text: "Read the alert first.\n",
        },
    ]);
    expect(await at.load()).toMatchObject([{ name: "home skills", skills }]);
});

it("allows a missing skills directory and skips folders without SKILL.md", async () => {
    const at = home();
    expect(await at.load()).toEqual([]);
    mkdirSync(join(at.dir, "skills", "empty"), { recursive: true });
    writeFileSync(
        join(at.dir, "skills", "ignored.md"),
        "Not a skill directory"
    );
    expect(await at.load()).toEqual([]);
});

it("refuses collisions between home skills and plugin skills or another home directory", async () => {
    const at = home();
    at.put("triage", document);
    await expect(
        Effect.runPromise(
            loadPlugins({
                files: pluginFiles(at.config, []),
                bundled: [
                    {
                        name: "plugin",
                        plugin: (h) =>
                            h.plugin({ skills: [readSkill(document)] }),
                    },
                ],
            })
        )
    ).rejects.toThrow(/skill.*triage.*already/);
    at.put("duplicate", document);
    await expect(at.load()).rejects.toThrow(/skill.*triage.*already/);
});

it.each([
    "No front matter",
    "---\nname: triage\n---\ntext",
    "---\nname: Bad\ndescription: check\n---\ntext",
    "---\nname: triage\ndescription: [bad\n---\ntext",
    "---\nname: triage\ndescription: ok\n---\n" + "x".repeat(20001),
])("stops loading a malformed home skill: %s", async (text) => {
    const at = home();
    at.put("bad", text);
    await expect(at.load()).rejects.toThrow(/Cannot load skill.*SKILL.md/);
});

it("reads quoted YAML and Windows line endings while keeping instruction text exact", () => {
    expect(
        readSkill(
            '---\r\nname: "quoted"\r\ndescription: "Check: alerts"\r\n---\r\n# Read\r\n'
        )
    ).toEqual({
        name: "quoted",
        description: "Check: alerts",
        text: "# Read\r\n",
    });
});
