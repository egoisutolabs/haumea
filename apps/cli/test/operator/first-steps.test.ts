// What a new operator reads on the way in: the steps `haumea init` names, the plugin line of the main help, and
// a config mistake told the same way by `ask --offline` as by `ask`.
import { describe, expect, it } from "vitest";
import { home } from "./home.ts";

describe("the first steps of a new operator", () => {
    it("names the offline try-out and the plugin starter in the steps after init", async () => {
        const at = home();

        expect(await at.run("init")).toBe(0);
        expect(at.said()).toMatch(/haumea ask --offline +try it with no model/);
        expect(at.said()).toMatch(/haumea plugin new <name> +write a plugin/);
    });

    it("says in the main help where every sub-command of `plugin` is listed", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        expect(await at.run("help")).toBe(0);
        expect(at.said()).toMatch(/haumea plugin .*haumea plugin --help/);

        at.clear();
        await at.run("plugin", "--help");

        for (const word of [
            "list",
            "new",
            "test",
            "add",
            "remove",
            "update",
            "check",
            "enable",
            "disable",
            "trust",
            "types",
        ])
            expect(at.said()).toContain(`haumea plugin ${word}`);
    });

    it.each([[["ask"]], [["ask", "--offline"]]])(
        "explains a config mistake in plain words before `%s` starts",
        async (words) => {
            const at = home();

            await at.run("init");
            at.edit((config) => ({
                ...config,
                models: { url: "http://127.0.0.1:9/v1", apiKey: "k" },
                http: { prot: 4100 },
            }));
            at.clear();

            expect(await at.run(...words)).toBe(1);
            expect(at.said()).toContain(
                "`http.prot` is not a key of the config. Did you mean `http.port`?"
            );
            expect(at.said()).not.toMatch(/SchemaError|^\s+at /m);
        }
    );
});

describe("the next step a message names", () => {
    it("says for a Source id that is taken how to give another id, or remove the one that is there", async () => {
        const at = home();

        await at.run("init");
        await at.run("source", "add", "webhook", "ci");
        at.clear();
        expect(await at.run("source", "add", "webhook", "ci")).toBe(1);
        expect(at.said()).toBe(
            "There is a Source ci already. Give the new one another id (haumea source add <kind> <id>), or remove that one first: haumea source remove ci. `haumea source list` shows the Sources."
        );
    });

    it("names `haumea tools` after `mcp add` as the command that lists the server's tools", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        expect(
            await at.run("mcp", "add", "builds", "https://mcp.example/mcp")
        ).toBe(0);
        expect(at.said()).toContain("`haumea tools` lists them");
        expect(at.said()).not.toContain("`haumea doctor` lists them");
    });
});
