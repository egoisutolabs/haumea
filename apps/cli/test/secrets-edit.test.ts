// Secret edits preserve Node's interpretation of every unrelated assignment.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { expect, it, onTestFinished } from "vitest";
import { setSecrets } from "../src/cli/setup-file.ts";

const home = (text = "") => {
    const directory = fs.mkdtempSync(join(tmpdir(), "haumea-secrets-edit-"));
    onTestFinished(() =>
        fs.rmSync(directory, { recursive: true, force: true })
    );
    const file = join(directory, ".env");
    fs.writeFileSync(file, text);

    return { directory, file, read: () => fs.readFileSync(file, "utf8") };
};

it("keeps assignment-like lines inside another secret and removes whole replaced values", () => {
    const at = home();
    const multi = "first\nKEEP=inside\nlast";
    setSecrets(at.directory, { MULTI: multi, KEEP: "outside" });
    setSecrets(at.directory, { KEEP: "new" });
    expect(parseEnv(at.read())).toEqual({ MULTI: multi, KEEP: "new" });
    setSecrets(at.directory, { MULTI: "replacement" });
    expect(parseEnv(at.read())).toEqual({ MULTI: "replacement", KEEP: "new" });
    expect(at.read()).not.toContain("last");
});

it.each(["'", '"', "`"])(
    "replaces exported multiline assignments quoted with %s",
    (quote) => {
        const at = home(
            `# keep this comment\nexport KEY=${quote}old\nKEEP=inside\nlast${quote}\nKEEP=outside\nexport KEY=duplicate\n`
        );

        setSecrets(at.directory, { KEY: "new" });
        expect(parseEnv(at.read())).toEqual({ KEY: "new", KEEP: "outside" });
        expect(at.read()).toBe("# keep this comment\nKEEP=outside\nKEY=new\n");
    }
);

it("preserves quoted whitespace, CRLF input, hashes, and literal escapes", () => {
    const before =
        "export MULTI=' first\r\nKEY=inside\r\nlast '\r\nHASH='a#b'\r\nESC='a\\nb'\r\nKEY=old\r\n";

    const at = home(before);
    setSecrets(at.directory, { KEY: "new\nvalue" });
    expect(parseEnv(at.read())).toEqual({
        ...parseEnv(before),
        KEY: "new\nvalue",
    });
});

it("refuses an edit when the whole file cannot round trip and keeps the original inode", () => {
    const at = home("KEEP='unfinished\n");
    const before = at.read();
    const inode = fs.statSync(at.file).ino;
    expect(() => setSecrets(at.directory, { KEY: "new" })).toThrow(
        /preserv|unterminated/i
    );
    expect(at.read()).toBe(before);
    expect(fs.statSync(at.file).ino).toBe(inode);
    expect(fs.readdirSync(at.directory)).toEqual([".env"]);
});

it("refuses a secret that Node cannot represent without replacing the file", () => {
    const at = home("KEEP=unchanged\n");
    expect(() => setSecrets(at.directory, { KEY: "'\"`\nnext" })).toThrow();
    expect(at.read()).toBe("KEEP=unchanged\n");
});

it("refuses a candidate that changes Node's reading of a nonstandard assignment", () => {
    const before = "DOT.KEY='first\nKEY=inside\nlast'\nKEY=old\n";
    const at = home(before);
    expect(parseEnv(before)["DOT.KEY"]).toBe("first\nKEY=inside\nlast");
    expect(() => setSecrets(at.directory, { KEY: "new" })).toThrow(
        "Cannot preserve every value"
    );
    expect(at.read()).toBe(before);
    expect(fs.readdirSync(at.directory)).toEqual([".env"]);
});
