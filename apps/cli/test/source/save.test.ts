// Tests that Source edits validate both stores and expose failed Policy writes.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Schema } from "effect";
import { expect, it } from "vitest";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { fieldsAt } from "../../src/cli/setup-file.ts";
import { seedPolicy, sourceHome } from "./home.ts";

it("adds and removes a Source in the config and stored Policy while keeping other live changes", async () => {
    const at = await sourceHome();
    const store = await seedPolicy(at);
    const first = await store.current();
    await store.save({ ...first.policy, mode: "auto" });
    await at.run("add", "teams", "ops");
    expect((await store.current()).policy).toMatchObject({
        mode: "auto",
        sources: { ops: { allowed: [] } },
    });
    expect(fieldsAt(at.config(), "sources")["ops"]).toBeDefined();
    await at.run("remove", "ops");
    expect((await store.current()).policy.sources["ops"]).toBeUndefined();
    expect(fieldsAt(at.config(), "sources")["ops"]).toBeUndefined();
    expect((await store.current()).revision).toBe(4);
});

it.each(["add", "remove"])(
    "stops %s when the Policy store cannot be read",
    async (verb) => {
        const at = await sourceHome();
        await at.run("add", "teams", "ops");
        mkdirSync(join(at.directory, "state"), { recursive: true });
        writeFileSync(join(at.directory, "state", "haumea.db"), "not sqlite");
        const before = at.read();
        await expect(
            verb === "add"
                ? at.run("add", "teams", "more")
                : at.run("remove", "ops")
        ).rejects.toThrow();
        expect(at.read()).toBe(before);
    }
);

it.each(["add", "remove"])(
    "restores the config when %s cannot save a Policy revision",
    async (verb) => {
        const at = await sourceHome();
        await at.run("add", "teams", "ops");
        const store = await seedPolicy(at);
        const db = new DatabaseSync(store.path);
        db.exec(
            "CREATE TRIGGER refuse_policy BEFORE INSERT ON policy_revision BEGIN SELECT RAISE(FAIL, 'Policy write refused'); END"
        );
        db.close();
        const before = at.read();
        await expect(
            verb === "add"
                ? at.run("add", "teams", "more")
                : at.run("remove", "ops")
        ).rejects.toThrow();
        expect(at.read()).toBe(before);
        expect((await store.current()).revision).toBe(1);
    }
);

it("refuses an add when the live Policy names an unconfigured Source, before writing", async () => {
    const at = await sourceHome();
    const store = await seedPolicy(at);
    const first = await store.current();
    await store.save({
        ...first.policy,
        sources: {
            ...first.policy.sources,
            absent: { allowed: [], bots: [], admission: {} },
        },
    });
    const before = at.read();
    await expect(at.run("add", "teams", "ops")).rejects.toThrow(
        "not configured: absent"
    );
    expect(at.read()).toBe(before);
    expect((await store.current()).revision).toBe(2);
});

it("refuses to remove the Source where a schedule posts, before changing either store", async () => {
    const at = await sourceHome();
    await at.run("add", "teams", "ops");

    const policy = Schema.decodeUnknownSync(PolicyConfig)(
        at.config()["policy"]
    );

    at.write({
        ...at.config(),
        schedules: [
            {
                id: "daily",
                cron: "0 9 * * *",
                text: "Check",
                post: { source: "ops", address: "room" },
                rule: "daily",
            },
        ],
        policy: {
            ...policy,
            rules: [
                {
                    id: "daily",
                    name: "Daily",
                    instruction: "Check",
                    enabled: true,
                },
            ],
            sources: {
                ...policy.sources,
                schedule: {
                    allowed: [],
                    bots: [],
                    admission: { daily: { unlistedUnaddressed: "inferred" } },
                },
            },
        },
    });
    const store = await seedPolicy(at);
    const before = at.read();
    await expect(at.run("remove", "ops")).rejects.toThrow('posts to "ops"');
    expect(at.read()).toBe(before);
    expect((await store.current()).revision).toBe(1);
});

it("reserves the schedule Source id without writing anything", async () => {
    const at = await sourceHome();
    const before = at.read();
    await expect(at.run("add", "teams", "schedule")).rejects.toThrow(
        "haumea's own"
    );
    expect(at.read()).toBe(before);
});
