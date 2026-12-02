// Tests Source rollback at the boundary between config publication and Policy saving.
import { statSync, unlinkSync } from "node:fs";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { PolicyConflict } from "@haumea/core/core/policy/store.ts";
import { fieldsAt } from "../../src/cli/setup-file.ts";
import { saveSource } from "../../src/cli/source.ts";
import { seedPolicy, sourceHome } from "./home.ts";

const entry = {
    kind: "teams",
    settings: { appId: "id", appPassword: "password", tenantId: "tenant" },
};

const part = { allowed: [], bots: [], admission: {} };
const conflict = new PolicyConflict({ current: 2 });

it("keeps a newer config edit and reports a rollback conflict when the Policy save fails", async () => {
    const at = await sourceHome();
    await seedPolicy(at);

    const persist = () =>
        Effect.sync(() =>
            at.write({
                ...at.config(),
                models: {
                    ...fieldsAt(at.config(), "models"),
                    worker: "concurrent-new-model",
                },
            })
        ).pipe(Effect.andThen(Effect.fail(conflict)));

    await expect(
        saveSource(at.context, "ops", entry, part, persist)
    ).rejects.toThrow(/Rollback conflict/);
    expect(fieldsAt(at.config(), "models")["worker"]).toBe(
        "concurrent-new-model"
    );
    expect(fieldsAt(at.config(), "sources")["ops"]).toBeDefined();
});

it("restores the prior config atomically when the published config is still current", async () => {
    const at = await sourceHome();
    await seedPolicy(at);
    const before = at.read();
    let publishedInode = 0;

    const persist = () =>
        Effect.sync(() => {
            publishedInode = statSync(at.file).ino;
            expect(fieldsAt(at.config(), "sources")["ops"]).toBeDefined();
        }).pipe(Effect.andThen(Effect.fail(conflict)));

    await expect(
        saveSource(at.context, "ops", entry, part, persist)
    ).rejects.toBe(conflict);
    expect(at.read()).toBe(before);
    expect(statSync(at.file).ino).not.toBe(publishedInode);
});

it("does not recreate a config deleted while the Policy save failed", async () => {
    const at = await sourceHome();
    await seedPolicy(at);

    const persist = () =>
        Effect.sync(() => unlinkSync(at.file)).pipe(
            Effect.andThen(Effect.fail(conflict))
        );

    await expect(
        saveSource(at.context, "ops", entry, part, persist)
    ).rejects.toThrow(/Rollback conflict/);
    expect(() => at.read()).toThrow(/ENOENT/);
});
