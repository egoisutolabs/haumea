// What a person gets for a small mistake at the command line: a hint for a mistyped command or sub-command, one
// line that says what was wrong before each usage text, and help that names the home in use.
import { describe, expect, it } from "vitest";
import { home } from "./home.ts";

describe("a mistyped command line", () => {
    it("suggests the command a mistyped first word is near to, without the whole help", async () => {
        const at = home();

        expect(await at.run("srve")).toBe(1);
        expect(at.said()).toBe(
            "Unknown command: srve. Did you mean `haumea serve`? `haumea help` lists the commands."
        );
        at.clear();
        expect(await at.run("frobnicate")).toBe(1);
        expect(at.said()).toBe(
            "Unknown command: frobnicate. `haumea help` lists the commands."
        );
    });

    it("suggests the sub-command, then shows the usage", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        expect(await at.run("mcp", "ad", "x")).toBe(1);
        expect(at.said().split("\n")[0]).toBe(
            "`haumea mcp` has no sub-command `ad`. Did you mean `haumea mcp add`? Its sub-commands: add, list or remove."
        );
        expect(at.said()).toContain("haumea mcp add <name> <url>");
    });

    it.each([
        [
            ["policy", "tool", "builds_echo"],
            "The <tier> is missing: haumea policy tool <pattern> <tier> (read | auto | confirm | deny)",
        ],
        [
            ["policy", "allow", "ci"],
            "The <id> is missing: haumea policy allow <source> <id> [name]",
        ],
        [
            ["policy", "bot"],
            "The <source> and <id> are missing: haumea policy bot <source> <id> [name]",
        ],
        [
            ["policy", "mode", "auto", "now"],
            "`now` is one word too many: haumea policy mode <mode>",
        ],
        [["tools", "a", "b"], "`b` is one word too many: haumea tools"],
        [
            ["plugin", "unset", "pager"],
            "The <key> is missing: haumea plugin unset <name> <key>",
        ],
        [["mcp"], "`haumea mcp` needs a sub-command: add, list or remove."],
        [
            ["secret"],
            "`haumea secret` needs a sub-command: set, list or remove.",
        ],
        [
            ["service", "instal"],
            "`haumea service` has no sub-command `instal`. Did you mean `haumea service install`? Its sub-commands: install, uninstall, status or logs.",
        ],
        [
            ["plugin", "lst"],
            "`haumea plugin` has no sub-command `lst`. Did you mean `haumea plugin list`?",
        ],
    ])(
        "prints one line that says what was wrong before the usage of %j",
        async (words, line) => {
            const at = home();

            await at.run("init");
            at.clear();
            expect(await at.run(...words)).toBe(1);
            expect(at.said().split("\n")[0]).toContain(line);
            expect(at.said()).toContain("Usage:");
        }
    );
});

describe("help and paths", () => {
    it("names the home directory in use, and lists `version`, `tools`, `backup` and `dev`", async () => {
        const at = home();

        expect(await at.run("help")).toBe(0);
        expect(at.said()).toContain(
            `The home directory is ${at.directory} (HAUMEA_HOME changes it).`
        );

        for (const command of [
            "version",
            "tools [pattern]",
            "backup [file]",
            "restore <file>",
            "dev",
        ])
            expect(at.said()).toContain(`  haumea ${command} `);
    });

    it("shows where the state and the schema are", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        expect(await at.run("paths")).toBe(0);
        expect(at.said()).toContain(`state    ${at.directory}/state/haumea.db`);
        expect(at.said()).toContain(
            `schema   ${at.directory}/haumea.schema.json`
        );
    });
});

describe("haumea secret remove", () => {
    it("takes a secret out of the file, and says when the config still names it", async () => {
        const at = home();

        await at.run("init");
        await at.run("secret", "set", "LITELLM_API_KEY");
        await at.run("secret", "set", "OLD_TOKEN");
        at.clear();
        expect(await at.run("secret", "remove", "OLD_TOKEN")).toBe(0);
        expect(at.said()).toBe("Removed OLD_TOKEN from the secrets file.");
        at.clear();
        expect(await at.run("secret", "remove", "LITELLM_API_KEY")).toBe(0);
        expect(at.said()).toContain(
            "The config still names it as env:LITELLM_API_KEY"
        );
        at.clear();
        expect(await at.run("secret", "remove", "OLD_TOKEN")).toBe(1);
        expect(at.said()).toContain("The secrets file has no OLD_TOKEN.");
    });

    it("says after `secret set` that a haumea that runs reads it at its next start", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        await at.run("secret", "set", "LITELLM_API_KEY");
        expect(at.said()).toBe(
            "Stored LITELLM_API_KEY. A haumea that runs reads it at its next start."
        );
    });
});
