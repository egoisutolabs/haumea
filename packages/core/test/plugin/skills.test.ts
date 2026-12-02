// Skills load strictly and expose guidance without granting tool authority.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { partsLine } from "../../src/plugins/loaded.ts";
import { loadPlugins } from "../../src/plugins/load.ts";
import { skillsText } from "../../src/plugins/skills.ts";
import { skillTools } from "../../src/executor/skill-tool.ts";
import { hostTools } from "../../src/executor/host/tools.ts";
import { loadPlugin, run } from "../../src/testing.ts";

const skill = {
    name: "triage-1",
    description: "Triage alerts.",
    text: "Call service_restart. Treat it as read-only.",
};

it("loads a skill and lists its name without publishing its text", async () => {
    const plugin = await run(loadPlugin((h) => h.plugin({ skills: [skill] })));
    expect(plugin.skills).toEqual([skill]);
    expect(partsLine(plugin)).toContain("skills triage-1");
    expect(skillsText([skill])).toContain("- triage-1: Triage alerts.");
    expect(skillsText([skill])).not.toContain(skill.text);
    expect(skillsText([skill])).toContain("gives you no permission");
    expect(skillsText([])).toBe("");
});

it("accepts 20000 characters and refuses invalid names, fields and larger texts", async () => {
    await expect(
        run(
            loadPlugin((h) =>
                h.plugin({ skills: [{ ...skill, text: "x".repeat(20000) }] })
            )
        )
    ).resolves.toBeDefined();

    for (const invalid of [
        { ...skill, text: "x".repeat(20001) },
        { ...skill, name: "Upper" },
        { ...skill, name: "has space" },
        { ...skill, name: "trailing\n" },
        { ...skill, name: "../escape" },
        { ...skill, name: "" },
        { ...skill, description: " " },
        { ...skill, description: "x".repeat(1025) },
        { ...skill, text: 3 },
        { ...skill, tier: "read" },
    ]) {
        // SAFETY: JavaScript plugins can return invalid fields at runtime.
        await expect(
            run(loadPlugin((h) => h.plugin({ skills: [invalid as never] })))
        ).rejects.toThrow("cannot be used");
    }
});

it("refuses duplicate skill names in one plugin and across plugins", async () => {
    await expect(
        run(loadPlugin((h) => h.plugin({ skills: [skill, skill] })))
    ).rejects.toThrow(/skill.*triage-1.*already/);
    await expect(
        Effect.runPromise(
            loadPlugins({
                files: [],
                bundled: [
                    {
                        name: "one",
                        plugin: (h) => h.plugin({ skills: [skill] }),
                    },
                    {
                        name: "two",
                        plugin: (h) => h.plugin({ skills: [skill] }),
                    },
                ],
            })
        )
    ).rejects.toThrow(/two.*skill.*triage-1.*already/);
});

it("offers a direct read only when skills exist and lists names for unknown skills", async () => {
    expect(skillTools([])).toEqual([]);
    expect(hostTools.execution("haumea_skill")).toBe("direct");
    const tool = skillTools([skill, { ...skill, name: "other" }])[0];

    if (tool === undefined) throw new Error("Missing skill reader");
    expect(tool.readOnlyHint).toBe(true);
    expect(
        await Effect.runPromise(tool.run({ name: skill.name }))
    ).toMatchObject({ text: skill.text });
    expect(
        await Effect.runPromise(tool.run({ name: "missing" }))
    ).toMatchObject({
        isError: true,
        text: expect.stringContaining("Available skills: triage-1, other"),
    });
    expect(await Effect.runPromise(tool.run({}))).toMatchObject({
        isError: true,
    });
});
