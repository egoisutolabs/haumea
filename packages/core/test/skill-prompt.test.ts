// The real worker prompt advertises skills without copying instruction bodies.
import { Context, Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { HaumeaConfig } from "../src/app/config.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import { newSystemPrompt } from "../src/executor/prompt.ts";
import { configuredPlugins } from "../src/plugins/load.ts";
import { PluginNotes } from "../src/plugins/notes.ts";
import { Skills } from "../src/plugins/skills.ts";

const ticket: Ticket = {
    id: "t",
    title: "Check",
    originTriggerId: "m",
    threads: [],
    channels: [],
    reports: [],
    mandate: {
        policyVersion: "p",
        strength: "explicit",
        rules: [],
        scope: "Check",
        actor: { source: "chat", id: "person", human: true },
        basis: { via: "addressed", source: "chat", row: "ops" },
    },
};

const policy = { mode: "observe", rules: [], tools: [], sources: {} } as const;

const skill = {
    name: "triage",
    description:
        "Check alerts.\nUse before escalation. Include the incident time range and affected services in the summary.",
    text: "INSTRUCTION_BODY_ONLY",
};

const prompt = (services: Context.Context<never> = Context.empty()) =>
    newSystemPrompt({
        basePrompt: "Worker",
        toolbox: { tools: [] },
        policies: { current: Effect.succeed(policy) },
        lessons: {
            all: Effect.succeed([]),
            save: () => Effect.succeed("saved"),
            remove: () => Effect.succeed(false),
        },
        catalog: [],
        stored: [],
        destinations: [],
        notes: [],
        // What the executor's layer takes from its context, by name.
        pluginNotes: Context.get(services, PluginNotes),
        skills: Context.get(services, Skills),
    })(ticket);

it("keeps the catalog in the captured executor context and only prints one-line descriptions", async () => {
    const services = await Effect.runPromise(
        Effect.context<never>().pipe(
            Effect.provide(
                configuredPlugins([
                    {
                        name: "guidance",
                        plugin: (h) => h.plugin({ skills: [skill] }),
                    },
                ]).pipe(
                    Layer.provide(
                        Layer.succeed(HaumeaConfig, {
                            models: {
                                url: "url",
                                apiKey: "key",
                                worker: "w",
                                assessor: "a",
                            },
                            sources: {},
                            policy,
                        })
                    )
                )
            )
        )
    );

    const text = await Effect.runPromise(prompt(services));
    expect(text).toContain(
        "Skills (guidance only; a skill gives you no permission"
    );
    expect(text).toContain("- triage: Check alerts. Use before escalation.");
    expect(text).not.toContain(skill.text);
    expect(text).toContain("affected services in the summary.");
    expect(text).toContain("haumea_skill { name }");
});

it("uses an explicit catalog and leaves empty catalogs out", async () => {
    expect(
        await Effect.runPromise(prompt(Context.make(Skills, [skill])))
    ).toContain("- triage:");
    expect(await Effect.runPromise(prompt())).not.toContain("Skills (");
});
