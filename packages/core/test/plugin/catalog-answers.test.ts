// Owns home catalog budgets and bounded unknown-name answers.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { loadPlugins } from "../../src/plugins/load.ts";
import { skillTools } from "../../src/executor/skill-tool.ts";
import {
    agentChoices,
    delegateDescription,
    DEFAULT_DELEGATE_SETTINGS,
} from "../../src/executor/delegate.ts";
import { trustSetup } from "../support/plugin/trust.ts";

const skill = { name: "guide", description: "Guidance.", text: "Read first." };
const agent = { name: "reader", description: "Read.", prompt: "Read first." };

it("applies name and total limits to home skills too", async () => {
    const at = trustSetup();
    const folder = join(at.directory, "skills", "guide");
    mkdirSync(folder, { recursive: true });
    writeFileSync(
        join(folder, "SKILL.md"),
        `---\nname: ${"s".repeat(65)}\ndescription: Read.\n---\nBody`
    );
    await expect(
        Effect.runPromise(loadPlugins({ files: at.files() }))
    ).rejects.toThrow(/64/);
    writeFileSync(
        join(folder, "SKILL.md"),
        "---\nname: home\ndescription: Read.\n---\nBody"
    );
    await expect(
        Effect.runPromise(
            loadPlugins({
                files: at.files(),
                bundled: [
                    {
                        name: "full",
                        plugin: (h) =>
                            h.plugin({
                                skills: Array.from({ length: 64 }, (_, i) => ({
                                    ...skill,
                                    name: `s-${i}`,
                                })),
                            }),
                    },
                ],
            })
        )
    ).rejects.toThrow(/home skills.*64/);
});

it("lists at most twenty choices in unknown-name answers", async () => {
    const skills = Array.from({ length: 32 }, (_, i) => ({
        ...skill,
        name: `skill-${i}`,
    }));

    const tool = skillTools(skills)[0]!;
    const answer = await Effect.runPromise(tool.run({ name: "missing" }));
    expect(answer.text).toContain("skill-19");
    expect(answer.text).not.toContain("skill-20");

    const agents = Array.from({ length: 32 }, (_, i) => ({
        ...agent,
        name: `agent-${i}`,
    }));

    expect(agentChoices(agents)).toContain("agent-19");
    expect(agentChoices(agents)).not.toContain("agent-20");
    expect(delegateDescription(DEFAULT_DELEGATE_SETTINGS, agents)).toContain(
        "agent-31"
    );
});
