// Owns isolated homes for tests of Source setup commands.
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Schema } from "effect";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { PolicyStore } from "@haumea/core/core/policy/store.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";
import { afterEach } from "vitest";
import type { Context } from "../../src/cli/context.ts";
import { init } from "../../src/cli/init.ts";
import { source } from "../../src/cli/source.ts";
import { readSetup, type Fields } from "../../src/cli/setup-file.ts";

const homes: Array<string> = [];

afterEach(() =>
    homes
        .splice(0)
        .forEach((home) => rmSync(home, { recursive: true, force: true }))
);

/** A config with unresolved secrets, as it is immediately after init. */
export const sourceHome = async () => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-source-"));
    homes.push(directory);
    const said: Array<string> = [];

    const context: Context = {
        cwd: directory,
        env: { HAUMEA_HOME: directory },
        say: (text) => said.push(text),
        readSecret: () => Promise.resolve(""),
    };

    await init(context, []);
    const file = join(directory, "haumea.json");

    return {
        context,
        directory,
        file,
        read: () => readFileSync(file, "utf8"),
        config: () => readSetup(file) ?? {},
        write: (value: Fields) => writeFileSync(file, JSON.stringify(value)),
        run: (...words: ReadonlyArray<string>) => source(context, words),
        said: () => said.join("\n"),
        plugin: (text: string) => {
            mkdirSync(join(directory, "plugins"), { recursive: true });
            writeFileSync(join(directory, "plugins", "custom.mjs"), text);
        },
    };
};

/** Seed the durable Policy and expose reads and revisions for tests. */
export const seedPolicy = async (
    at: Awaited<ReturnType<typeof sourceHome>>
) => {
    const path = join(at.directory, "state", "haumea.db");
    const layer = sqliteAt(path);

    const policy = Schema.decodeUnknownSync(PolicyConfig)(
        at.config()["policy"]
    );

    await Effect.runPromise(
        Effect.flatMap(PolicyStore, (store) => store.seed(policy)).pipe(
            Effect.provide(layer)
        )
    );

    return {
        path,
        current: () =>
            Effect.runPromise(
                Effect.flatMap(PolicyStore, (store) => store.current).pipe(
                    Effect.provide(layer)
                )
            ),
        save: (next: PolicyConfig) =>
            Effect.runPromise(
                Effect.flatMap(PolicyStore, (store) =>
                    store.save(next, 1, "test")
                ).pipe(Effect.provide(layer))
            ),
    };
};
