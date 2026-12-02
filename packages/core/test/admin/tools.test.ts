// Owns checks of one tool as a person reads it: where it comes from, the rule that decides a call, its arguments
// and its example call. `haumea tools` and the dashboard's Tools tab both show this view.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { settingsView } from "../../src/admin/settings.ts";
import {
    decided,
    NO_RULE,
    originOf,
    toolFacts,
} from "../../src/admin/tools.ts";
import type { AgentTool } from "../../src/agent/tool.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";

const policy = (tools: PolicyConfig["tools"]): PolicyConfig => ({
    mode: "auto",
    rules: [],
    sources: {},
    tools,
});

const lookup: AgentTool = {
    name: "on_call_lookup",
    description: "  Who is on call for a team.\nReads the rota.  ",
    readOnlyHint: true,
    parameters: {
        type: "object",
        properties: {
            team: { type: "string", description: "The team's name." },
            day: { type: "string", enum: ["today", "tomorrow"] },
            limit: { type: "integer", default: 3 },
        },
        required: ["team", "day"],
    },
    run: () => Effect.succeed({ text: "", isError: false, terminate: false }),
};

it("names the rule that decides a call, by its number in the Policy", () => {
    const found = decided(
        policy([
            { tool: "builds_*", tier: "confirm" },
            { tool: "on_call_*", tier: "read" },
            { tool: "*", tier: "deny" },
        ]),
        "on_call_lookup"
    );

    expect(found.tier).toBe("read");
    expect(found.policy).toBe("read (rule 2)");
    // The rule after the first one that decides every call never decides.
    expect(found.rules).toEqual([
        { number: 2, pattern: "on_call_*", tier: "read" },
    ]);
    expect(found.open).toBe(false);
});

it("lists each rule that looks at the arguments, and says that no rule may decide", () => {
    const found = decided(
        policy([
            {
                tool: "on_call_lookup",
                args: { team: "payments" },
                tier: "auto",
            },
        ]),
        "on_call_lookup"
    );

    expect(found.policy).toBe(
        'auto when its arguments fit {"team":"payments"} (rule 1), else no rule: the call does not run'
    );
    expect(found.rules[0]?.when).toEqual({ team: "payments" });
    expect(found.open).toBe(true);
});

it("says that a tool no rule names cannot be called", () => {
    const found = decided(policy([]), "on_call_lookup");

    expect(found).toEqual({ policy: NO_RULE, rules: [], open: true });
});

it("reads the arguments from the JSON Schema and writes one call that the schema accepts", () => {
    const facts = toolFacts(lookup, policy([]));

    expect(facts.description).toBe(
        "Who is on call for a team.\nReads the rota."
    );
    expect(facts.arguments).toEqual([
        {
            name: "team",
            type: "text",
            required: true,
            description: "The team's name.",
        },
        {
            name: "day",
            type: "text",
            required: true,
            values: ["today", "tomorrow"],
        },
        { name: "limit", type: "whole number", required: false },
    ]);
    // Every needed argument, with a value the schema names when it names one.
    expect(facts.example).toBe(
        'call on_call_lookup {"team":"text","day":"today"}'
    );
});

it("says where a tool comes from: its plugin, or the tool server with the longest fitting name", () => {
    const plugins = new Map([["on_call_lookup", "on-call"]]);

    expect(originOf("on_call_lookup", ["on"], plugins)).toEqual({
        kind: "plugin",
        name: "on-call",
    });
    expect(originOf("builds_ci_run", ["builds", "builds_ci"], plugins)).toEqual(
        { kind: "server", name: "builds_ci" }
    );
    expect(originOf("todo", ["builds"], plugins)).toBeUndefined();
});

it("shows a setting as the config has it, and never the value of a secret", () => {
    const shown = settingsView(
        {
            secret: "s3cr3t-value",
            thread: "{thread}",
            retries: 3,
            token: "written-in-the-file",
            headers: { Authorization: "Bearer abc" },
        },
        [
            {
                name: "CI_SECRET",
                value: "s3cr3t-value",
                path: ["sources", "ci", "settings", "secret"],
            },
            {
                name: "CI_AUTH",
                value: "Bearer abc",
                path: ["sources", "ci", "settings", "headers", "Authorization"],
            },
        ],
        ["sources", "ci", "settings"]
    );

    expect(shown).toEqual([
        { name: "secret", value: "env:CI_SECRET", env: "CI_SECRET" },
        { name: "thread", value: "{thread}" },
        { name: "retries", value: "3" },
        { name: "token", value: "(written in the config file, not shown)" },
        { name: "headers", value: "env:CI_AUTH" },
    ]);
    expect(JSON.stringify(shown)).not.toContain("s3cr3t-value");
    expect(JSON.stringify(shown)).not.toContain("Bearer abc");
    expect(JSON.stringify(shown)).not.toContain("written-in-the-file");
});
