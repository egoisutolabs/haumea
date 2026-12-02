// Setup edits must preserve saved values and publish only complete files.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { command } from "../src/cli/main.ts";
import { Problem } from "../src/cli/problem.ts";
import {
    fieldsAt,
    listAt,
    missingSecrets,
    setSecrets,
    writeSetup,
} from "../src/cli/setup-file.ts";

const directories: Array<string> = [];

const home = () => {
    const directory = fs.mkdtempSync(join(tmpdir(), "setup-file-"));
    directories.push(directory);
    const said: Array<string> = [];

    const context = {
        cwd: directory,
        env: { HAUMEA_HOME: directory },
        say: (text: string) => said.push(text),
        readSecret: () => Promise.resolve("key"),
    };

    return { directory, file: join(directory, "haumea.json"), context, said };
};

afterEach(() => {
    for (const directory of directories.splice(0))
        fs.rmSync(directory, { recursive: true, force: true });
});

describe("setup fields", () => {
    it("defaults only absent fields and keeps valid entries intact", () => {
        expect(fieldsAt({}, "sources")).toEqual({});
        expect(listAt({}, "mcp")).toEqual([]);
        const server = { name: "demo", url: "env:URL", extra: true };
        expect(fieldsAt({ sources: server }, "sources")).toBe(server);
        expect(listAt({ mcp: [server] }, "mcp")).toEqual([server]);
    });
    it.each([null, false, 3, "text", []])(
        "refuses a malformed object: %j",
        (value) => {
            const read = () => fieldsAt({ sources: value }, "sources");

            expect(read).toThrow(Problem);
            expect(read).toThrow("sources");
        }
    );
    it.each([null, false, 3, "text", {}])(
        "refuses a malformed list: %j",
        (value) => {
            expect(() => listAt({ mcp: value }, "mcp")).toThrow(Problem);
            expect(() => listAt({ mcp: value }, "mcp")).toThrow("mcp");
        }
    );
    it.each([null, false, 3, "text", []])(
        "names the invalid list entry: %j",
        (value) => {
            expect(() => listAt({ mcp: [{}, value] }, "mcp")).toThrow("mcp[1]");
        }
    );
    it.each([null, {}, [null], [[], { name: "bad" }]])(
        "refuses MCP edits without changing malformed config: %j",
        async (mcp) => {
            const at = home();
            const before = JSON.stringify({ mcp, retained: "env:KEEP" });
            fs.writeFileSync(at.file, before);

            for (const words of [
                ["add", "demo", "https://example.test"],
                ["remove", "bad"],
            ]) {
                expect(await command(at.context, ["mcp", ...words])).toBe(1);
                expect(fs.readFileSync(at.file, "utf8")).toBe(before);
            }

            expect(at.said.join("\n")).toContain("mcp");
        }
    );
});

describe("setup writes", () => {
    it("replaces complete config and keeps its existing permissions", () => {
        const at = home();
        fs.writeFileSync(at.file, "old");
        fs.chmodSync(at.file, 0o640);
        const old = join(at.directory, "old");
        fs.linkSync(at.file, old);
        writeSetup(at.file, { kept: "env:KEY" });
        expect(fs.readFileSync(old, "utf8")).toBe("old");
        expect(fs.readFileSync(at.file, "utf8")).toBe(
            '{\n    "kept": "env:KEY"\n}\n'
        );
        expect(fs.statSync(at.file).mode & 0o777).toBe(0o640);
        expect(fs.readdirSync(at.directory).sort()).toEqual([
            "haumea.json",
            "old",
        ]);
    });
    it("creates private files and keeps secrets private on replacement", () => {
        const at = home();
        writeSetup(at.file, {});
        setSecrets(at.directory, { KEY: "first", KEEP: "two words" });
        const file = join(at.directory, ".env");
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        fs.chmodSync(file, 0o644);
        fs.linkSync(file, join(at.directory, "old"));
        setSecrets(at.directory, { KEY: "second" });
        expect(fs.readFileSync(join(at.directory, "old"), "utf8")).toContain(
            "KEY=first"
        );
        expect(fs.readFileSync(file, "utf8")).toContain(
            "KEEP=two words\nKEY=second\n"
        );

        for (const path of [at.file, file])
            expect(fs.statSync(path).mode & 0o777).toBe(0o600);
    });
    it("leaves the destination intact and removes the temporary file if rename fails", () => {
        const at = home();
        fs.mkdirSync(at.file);
        fs.writeFileSync(join(at.file, "keep"), "original");
        expect(() => writeSetup(at.file, {})).toThrow();
        expect(fs.readFileSync(join(at.file, "keep"), "utf8")).toBe("original");
        expect(fs.readdirSync(at.directory)).toEqual(["haumea.json"]);
    });
    it.each(["secret", "serve", "ask", "doctor"])(
        "%s reports an unreadable secrets file and stops",
        async (name) => {
            const at = home();
            const file = join(at.directory, ".env");
            fs.mkdirSync(file);
            writeSetup(at.file, {});
            expect(() => missingSecrets({}, at.directory, {})).toThrow(Problem);
            await expect(command(at.context, [name, "list"])).resolves.toBe(1);
            expect(at.said.join("\n")).toContain(file);
        }
    );
});
