// Each topic has one test written as a home author writes it: for Node's own test runner, with `effectTest`
// (`<example>.home-test.mjs`). This file runs each of them the way a home does: the example and its test are
// copied into the `plugins/` folder of a new home outside the repository, and `haumea plugin test` runs them
// with nothing installed.
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    realpathSync,
    rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { command } from "../../apps/cli/src/cli/main.ts";
import { haumea } from "../../apps/cli/test/support/haumea-process.ts";

const examples = fileURLToPath(new URL("..", import.meta.url));

const TOPICS = [
    "agents",
    "commands",
    "hooks",
    "models",
    "panels",
    "recipes",
    "sources",
    "state",
    "tools",
];

/** The home tests of the examples: the topic folder, and the example's name. */
const HOME_TESTS = TOPICS.flatMap((topic) =>
    readdirSync(join(examples, topic))
        .filter((file) => file.endsWith(".home-test.mjs"))
        .map((file) => [topic, basename(file, ".home-test.mjs")] as const)
);

it("has a home test for every topic", () => {
    expect([...new Set(HOME_TESTS.map(([topic]) => topic))]).toEqual(TOPICS);
});

it.each(HOME_TESTS)(
    "runs %s/%s.home-test.mjs green under `haumea plugin test`, from a home outside the repository",
    async (topic, name) => {
        const dir = realpathSync(
            mkdtempSync(join(tmpdir(), "haumea-home-test-"))
        );

        const config = join(dir, "haumea.json");

        onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

        expect(
            await command(
                {
                    env: { HAUMEA_HOME: dir, HAUMEA_CONFIG: config },
                    cwd: dir,
                    say: () => undefined,
                    readSecret: async () => "",
                },
                ["init"]
            )
        ).toBe(0);

        mkdirSync(join(dir, "plugins"), { recursive: true });

        const plugin = ["mjs", "ts"]
            .map((extension) => `${name}.${extension}`)
            .find((file) => existsSync(join(examples, topic, file)));

        if (plugin === undefined) throw new Error(`No example ${name}.`);

        copyFileSync(
            join(examples, topic, plugin),
            join(dir, "plugins", plugin)
        );
        copyFileSync(
            join(examples, topic, `${name}.home-test.mjs`),
            join(dir, "plugins", `${name}.test.mjs`)
        );

        const ran = haumea(config, ["plugin", "test", name]);

        expect(ran.output).toMatch(/fail 0/);
        expect(ran.status, ran.output).toBe(0);
    },
    120_000
);
