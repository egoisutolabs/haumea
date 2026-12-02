// Missing secrets are optional; files that cannot be read must stop startup.
import {
    chmodSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { readConfig } from "../src/app/config.ts";
import { afterEach, describe, expect, it } from "vitest";
import { secretsAt, withSecrets } from "../src/app/home.ts";

const directories: Array<string> = [];

const home = () => {
    const directory = mkdtempSync(join(tmpdir(), "home-secrets-"));
    directories.push(directory);

    return directory;
};

afterEach(() => {
    for (const directory of directories.splice(0))
        rmSync(directory, { recursive: true, force: true });
});

describe("secrets files", () => {
    it("allows a missing file and keeps the supplied environment", () => {
        const directory = home();
        expect([...secretsAt(directory)]).toEqual([]);
        expect(withSecrets({ KEY: "environment" }, directory)).toEqual({
            KEY: "environment",
        });
    });
    it("reads secrets and lets explicit environment values win", () => {
        const directory = home();
        writeFileSync(join(directory, ".env"), 'KEY=file\nOTHER="two words"\n');
        expect(secretsAt(directory).get("KEY")).toBe("file");
        expect(
            withSecrets({ KEY: "environment", OTHER: undefined }, directory)
        ).toEqual({ KEY: "environment", OTHER: "two words" });
    });
    it("names a secrets path that is a directory", () => {
        const directory = home();
        const file = join(directory, ".env");
        mkdirSync(file);
        expect(() => secretsAt(directory)).toThrow(
            `Cannot read secrets file ${file}`
        );
        expect(() => withSecrets({ KEY: "environment" }, directory)).toThrow(
            file
        );
    });
    it.skipIf(process.getuid?.() === 0)(
        "names a secrets file without read permission",
        () => {
            const directory = home();
            const file = join(directory, ".env");
            writeFileSync(file, "KEY=file");
            chmodSync(file, 0);

            try {
                expect(() => secretsAt(directory)).toThrow(
                    `Cannot read secrets file ${file}`
                );
                expect(() => withSecrets({}, directory)).toThrow(file);
            } finally {
                chmodSync(file, 0o600);
            }
        }
    );
    it("returns a config error with the secrets filename before decoding", async () => {
        const directory = home();
        const file = join(directory, ".env");
        mkdirSync(file);
        writeFileSync(join(directory, "haumea.json"), "{}");

        const failure = readConfig({ HAUMEA_HOME: directory }, directory).pipe(
            Effect.flip
        );

        await expect(Effect.runPromise(failure)).resolves.toMatchObject({
            _tag: "ConfigFileError",
            message: expect.stringContaining(file),
        });
    });
    it("does not mistake an invalid parent path for a missing file", () => {
        const file = join(home(), "parent");
        writeFileSync(file, "not a directory");
        expect(() => secretsAt(file)).toThrow(join(file, ".env"));
    });
});
