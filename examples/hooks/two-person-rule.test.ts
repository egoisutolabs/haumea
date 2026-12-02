// Check which tools get a second person, and that a pattern's other characters stay literal.
import {
    checkToolCall,
    guardToolCall,
    loadPlugin,
    run,
} from "@haumea/core/testing";
import { expect, it } from "vitest";

const file = new URL("./two-person-rule.mjs", import.meta.url);

/** What the hooks say of one tool. The host turns `confirm` into a wait for an Approval. */
const asked = async (tools: string[], tool: string) => {
    const plugin = await run(
        loadPlugin(file, {
            settings: { "two-person-rule": { tools } },
        })
    );

    return run(
        checkToolCall(plugin, {
            ticket: { id: "ticket-1", title: "Release 4.2" },
            call: { id: "call-1", tool, args: {} },
            tier: "auto",
        })
    );
};

it("asks for a person on a named tool and on a tool that matches a pattern", async () => {
    const tools = ["deploy_*", "db_migrate"];

    expect(await asked(tools, "db_migrate")).toEqual({
        confirm:
            "two-person-rule: db_migrate needs a second person. Check the change before you approve.",
    });
    expect(await asked(tools, "deploy_production")).toMatchObject({
        confirm: expect.stringContaining("deploy_production"),
    });
});

it("adds a person to a call the Policy allows, and cannot allow a call the Policy denies", async () => {
    const plugin = await run(
        loadPlugin(file, {
            settings: { "two-person-rule": { tools: ["db_migrate"] } },
        })
    );

    const call = {
        tool: "db_migrate",
        args: {},
        tools: [{ name: "db_migrate", answer: "migrated" }],
    };

    expect(
        await run(
            guardToolCall(plugin, {
                ...call,
                policy: { tools: [{ tool: "db_migrate", tier: "auto" }] },
            })
        )
    ).toMatchObject({ tier: "confirm" });
    // No rule of the Policy names the tool: the hook's `confirm` grants nothing.
    expect(
        await run(guardToolCall(plugin, { ...call, policy: { tools: [] } }))
    ).toEqual({ tier: "deny" });
});

it("leaves every other tool to the Policy", async () => {
    const tools = ["deploy_*", "db.migrate"];

    expect(await asked(tools, "status_read")).toBeUndefined();
    expect(await asked(tools, "redeploy_production")).toBeUndefined();
    // "." is a dot here, not any character.
    expect(await asked(tools, "db_migrate")).toBeUndefined();
    expect(await asked([], "deploy_production")).toBeUndefined();
});

it("refuses settings that are no list of names", async () => {
    await expect(
        run(
            loadPlugin(file, {
                settings: { "two-person-rule": { tools: "*" } },
            })
        )
    ).rejects.toThrow("tools");
});
