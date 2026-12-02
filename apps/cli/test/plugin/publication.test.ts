// A starter is published completely and never replaces another writer's file.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { publishPluginFile } from "../../src/cli/plugin/new.ts";

const home = () => {
    const directory = fs.mkdtempSync(join(tmpdir(), "haumea-publication-"));
    onTestFinished(() =>
        fs.rmSync(directory, { recursive: true, force: true })
    );

    return directory;
};

it("publishes a private, complete file and removes its temporary name", () => {
    const directory = home();
    const file = join(directory, "demo.mjs");
    publishPluginFile(file, "export default h => h.plugin({});");
    expect(fs.readFileSync(file, "utf8")).toBe(
        "export default h => h.plugin({});"
    );
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.readdirSync(directory)).toEqual(["demo.mjs"]);
});

it("preserves a file created by another writer before publication and cleans its temporary file", () => {
    const directory = home();
    const file = join(directory, "demo.mjs");
    fs.writeFileSync(file, "another writer");
    expect(() => publishPluginFile(file, "replacement")).toThrow(
        "already exists"
    );
    expect(fs.readFileSync(file, "utf8")).toBe("another writer");
    expect(fs.readdirSync(directory)).toEqual(["demo.mjs"]);
});
