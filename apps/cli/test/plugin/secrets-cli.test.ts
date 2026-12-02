// Owns regressions for env secret provenance in CLI loads, probes and command failures.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { command } from "../../src/cli/main.ts";
import { writeSetup } from "../../src/cli/setup-file.ts";

const home = (body: string) => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-cli-secret-"));
    const config = join(dir, "haumea.json");
    const said: Array<string> = [];
    mkdirSync(join(dir, "plugins"));
    writeFileSync(
        join(dir, "plugins", "private.mjs"),
        `export default h=>h.configure({settings: h.Settings()("private", h.Schema.Struct({token:h.Schema.String})), make:({token})=>{${body}}});`
    );
    writeSetup(config, { pluginSettings: { private: { token: "env:TOKEN" } } });
    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));

    const context = {
        cwd: dir,
        env: { HAUMEA_CONFIG: config, TOKEN: "abc12" },
        say: (text: string) => void said.push(text),
        readSecret: async () => "",
    };

    return { said, cli: (...words: Array<string>) => command(context, words) };
};

it.each([["private"], ["plugin", "check"]])(
    "redacts a failure with the secret in configured make through %j",
    async (...words) => {
        const at = home(
            'throw new TypeError("Failed to parse URL from " + token);'
        );

        expect(await at.cli(...words)).toBe(1);
        expect(at.said.join("\n")).toContain("Failed to parse URL");
        expect(at.said.join("\n")).not.toContain("abc12");
        expect(at.said.join("\n")).toContain("[redacted:env:TOKEN]");
    }
);

it("redacts a configured command's native fetch failure", async () => {
    const at = home(
        'return h.plugin({commands:[h.command({name:"private",description:"probe",run:()=>h.Effect.promise(()=>fetch(token))})]});'
    );

    expect(await at.cli("private")).toBe(1);
    expect(at.said.join("\n")).toContain("Failed to parse URL");
    expect(at.said.join("\n")).not.toContain("abc12");
    expect(at.said.join("\n")).toContain("[redacted:env:TOKEN]");
});
