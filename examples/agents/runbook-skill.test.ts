// Check that each runbook is a skill the worker can read, and that the notes only name them.
import { loadPlugin, runTicket, run } from "@haumea/core/testing";
import { expect, it } from "vitest";

const file = new URL("./runbook-skill.mjs", import.meta.url);

it("makes one skill for each runbook and names them in the notes", async () => {
    const plugin = await run(loadPlugin(file));

    expect(plugin.skills).toEqual([
        {
            name: "disk-full",
            description: "A host reports a full or nearly full disk.",
            text: "1. Read the disk usage by directory.\n2. Name the three largest directories and what writes to them.\n3. Propose a cleanup. Delete nothing without an Approval.",
        },
        expect.objectContaining({ name: "queue-backlog" }),
    ]);
    expect(plugin.notes).toContain("disk-full, queue-backlog");
    // The steps are read on demand. They are not in every prompt.
    expect(plugin.notes).not.toContain("Read the disk usage");
    expect(plugin.tools).toEqual([]);
});

it("gives the worker a runbook's steps through the host's skill tool, with no permission", async () => {
    const result = await run(
        runTicket({
            plugin: file,
            policy: { tools: [] },
            turns: [
                {
                    calls: [
                        {
                            id: "read",
                            tool: "haumea_skill",
                            args: { name: "queue-backlog" },
                        },
                    ],
                },
                {
                    report: {
                        state: "blocked",
                        text: "No tool reads the queue. A person must check it.",
                    },
                },
            ],
        })
    );

    expect(result.refused).toEqual([]);
    expect(JSON.stringify(result.journal.transcript)).toContain(
        "2. Check the last deploy of the consumer."
    );
});
