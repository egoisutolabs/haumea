// Owns rejection of oversized skill and helper catalogs before startup.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { loadPlugins } from "../../src/plugins/load.ts";
import { skillsText } from "../../src/plugins/skills.ts";
import { loadPlugin, run } from "../../src/testing.ts";

const skill = { name: "guide", description: "Guidance.", text: "Read first." };
const agent = { name: "reader", description: "Read.", prompt: "Read first." };

it.each(["skills", "agents"] as const)(
    "rejects a %s name beyond 64 characters",
    async (part) => {
        await expect(
            run(
                loadPlugin((h) =>
                    h.plugin({
                        name: "oversized",
                        [part]: [
                            {
                                ...(part === "skills" ? skill : agent),
                                name: "x".repeat(65),
                            },
                        ],
                    })
                )
            )
        ).rejects.toThrow(/64/);
    }
);

it("rejects a helper description beyond 1024 characters", async () => {
    await expect(
        run(
            loadPlugin((h) =>
                h.plugin({
                    agents: [{ ...agent, description: "x".repeat(1025) }],
                })
            )
        )
    ).rejects.toThrow(/1024/);
});

it("accepts the name and description boundaries", async () => {
    await expect(
        run(
            loadPlugin((h) =>
                h.plugin({
                    skills: [
                        {
                            ...skill,
                            name: "s".repeat(64),
                            description: "x".repeat(1024),
                        },
                    ],
                    agents: [
                        {
                            ...agent,
                            name: "a".repeat(64),
                            description: "x".repeat(1024),
                        },
                    ],
                })
            )
        )
    ).resolves.toBeDefined();
});

it.each([
    ["skills", 64],
    ["agents", 32],
] as const)("counts %s across plugins", async (part, limit) => {
    const first = Array.from({ length: limit }, (_, i) => ({
        ...(part === "skills" ? skill : agent),
        name: `entry-${i}`,
    }));

    await expect(
        Effect.runPromise(
            loadPlugins({
                files: [],
                bundled: [
                    {
                        name: "first",
                        plugin: (h) => h.plugin({ [part]: first }),
                    },
                    {
                        name: "overflow",
                        plugin: (h) =>
                            h.plugin({
                                [part]: [
                                    {
                                        ...(part === "skills" ? skill : agent),
                                        name: "last",
                                    },
                                ],
                            }),
                    },
                ],
            })
        )
    ).rejects.toThrow(new RegExp(`overflow.*${limit}`));
});

it("rejects a combined catalog beyond 16384 characters and names its plugin", async () => {
    await expect(
        run(
            loadPlugin((h) =>
                h.plugin({
                    name: "large-catalog",
                    skills: Array.from({ length: 8 }, (_, i) => ({
                        ...skill,
                        name: `skill-${i}`,
                        description: "x".repeat(1024),
                    })),
                    agents: Array.from({ length: 8 }, (_, i) => ({
                        ...agent,
                        name: `agent-${i}`,
                        description: "x".repeat(1024),
                    })),
                })
            )
        )
    ).rejects.toThrow(/large-catalog.*16384/);
});

it("accepts exactly 16384 catalog characters and refuses the next character", async () => {
    const skills = Array.from({ length: 16 }, (_, index) => ({
        ...skill,
        name: `skill-${index}`,
        description: index < 15 ? "x".repeat(1024) : "x",
    }));

    skills[15]!.description = "x".repeat(16384 - skillsText(skills).length + 1);
    expect(skillsText(skills)).toHaveLength(16384);
    await expect(
        run(loadPlugin((h) => h.plugin({ skills })))
    ).resolves.toBeDefined();
    skills[15]!.description += "x";
    await expect(run(loadPlugin((h) => h.plugin({ skills })))).rejects.toThrow(
        /16384/
    );
});
