// Owns witnesses for secret text returned by plugins through host APIs.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { pluginView } from "../../src/admin/plugins.ts";
import { skillTools } from "../../src/executor/skill-tool.ts";
import { pluginGates } from "../../src/plugins/gates.ts";
import { pluginNotesText } from "../../src/plugins/notes.ts";
import { agentsText } from "../../src/plugins/agent.ts";
import { skillsText } from "../../src/plugins/skills.ts";
import { configured } from "../support/plugin/redact.ts";

const secret = "abc12";
const mark = "[redacted:env:PRIVATE_ENDPOINT]";

const called = {
    ticket: { id: "k1", title: "Work" },
    callId: "c1",
    tool: "read",
    args: {},
    tier: "auto",
} as const;

it.each(["text", "error", "unknown"])(
    "redacts a tool's %s result",
    async (kind) => {
        const [plugin] = await configured(
            (h) =>
                h.plugin({
                    tools: [
                        h.tool({
                            name: "read",
                            description: "Read",
                            parameters: Schema.Struct({}),
                            run: () =>
                                Effect.sync(() =>
                                    kind === "text"
                                        ? secret
                                        : {
                                              text: secret,
                                              isError: true,
                                              unknownOutcome:
                                                  kind === "unknown",
                                          }
                                ),
                        }),
                    ],
                }),
            secret
        );

        const output = await Effect.runPromise(plugin!.tools[0]!.run({}));
        expect(output.text).toBe(mark);
        expect(output.isError).toBe(kind !== "text");

        if (kind === "unknown") expect(output.unknownOutcome).toBe(true);
    }
);

it.each(["deny", "confirm"] as const)(
    "redacts a hook's %s reason",
    async (kind) => {
        const plugins = await configured(
            (h) =>
                h.plugin({
                    hooks: h.hooks({
                        toolCall: () =>
                            Effect.sync(() =>
                                kind === "deny"
                                    ? { deny: secret }
                                    : { confirm: secret }
                            ),
                    }),
                }),
            secret
        );

        const word = await Effect.runPromise(
            pluginGates(plugins).before(called)
        );

        expect(word?.why).toContain(mark);
        expect(word?.why).not.toContain(secret);
        expect(word?._tag).toBe(kind === "deny" ? "Refuse" : "Confirm");
    }
);

it("redacts skill descriptions and text before the catalog and reader use them", async () => {
    const [plugin] = await configured(
        (h) =>
            h.plugin({
                skills: [
                    {
                        name: "guide",
                        description: secret,
                        text: secret,
                    },
                ],
            }),
        secret
    );

    expect(skillsText(plugin!.skills!)).toContain(mark);

    const output = await Effect.runPromise(
        skillTools(plugin!.skills!)[0]!.run({ name: "guide" })
    );

    expect(output.text).toBe(mark);
});

it("redacts helper names, descriptions and prompts before prompts and dashboard use them", async () => {
    const [plugin] = await configured(
        (h) =>
            h.plugin({
                agents: [
                    {
                        name: `helper-${secret}`,
                        description: secret,
                        prompt: secret,
                    },
                ],
            }),
        secret
    );

    const helpers = plugin!.agents!;
    expect(helpers[0]!.name).toMatch(/^[a-z0-9-]+$/);
    expect(helpers[0]!.name.length).toBeLessThanOrEqual(64);
    expect(helpers[0]!.prompt).toBe(mark);
    expect(agentsText(helpers)).not.toContain(secret);
    expect(
        JSON.stringify(await Effect.runPromise(pluginView(plugin!)))
    ).not.toContain(secret);
});

it("redacts notes before composing the worker prompt", async () => {
    const plugins = await configured(
        (h) => h.plugin({ notes: secret }),
        secret
    );

    expect(pluginNotesText(plugins)).toContain(mark);
    expect(pluginNotesText(plugins)).not.toContain(secret);
});
