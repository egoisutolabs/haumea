// `haumea config set` and `haumea source set`: a drill changes a port, the model of a role and a setting of a
// Source without an editor. The config is checked before it is written, and a value that does not fit, or a
// secret typed as a value, leaves the file as it was.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fieldsAt } from "../../src/cli/setup-file.ts";
import { home } from "./home.ts";

const fresh = async () => {
    const at = home();

    await at.run("init");
    at.clear();

    return at;
};

describe("haumea config set", () => {
    it("writes the ports and the model of a role, each read as a number or a text", async () => {
        const at = await fresh();

        expect(
            await at.run(
                "config",
                "set",
                "http.port=5778",
                "http.adminPort=5779",
                "models.worker=plugin:rules"
            )
        ).toBe(0);

        expect(fieldsAt(at.read(), "http")).toMatchObject({
            port: 5778,
            adminPort: 5779,
        });
        expect(fieldsAt(at.read(), "models")["worker"]).toBe("plugin:rules");
        expect(at.said()).toContain(
            "Wrote http.port, http.adminPort, models.worker to"
        );
        expect(at.said()).toContain(
            "A haumea that runs reads the config at its next start."
        );
    });

    it("writes nothing when a value does not fit the config, and names the mistake", async () => {
        const at = await fresh();
        const before = readFileSync(at.file, "utf8");

        expect(await at.run("config", "set", "http.port=many")).toBe(1);
        expect(at.said()).toContain("http.port");
        expect(readFileSync(at.file, "utf8")).toBe(before);

        at.clear();
        expect(await at.run("config", "set", "htp.port=1")).toBe(1);
        expect(readFileSync(at.file, "utf8")).toBe(before);
    });

    it("does not write a secret as a value, and points to the commands of the Policy and of a plugin's settings", async () => {
        const at = await fresh();
        const before = readFileSync(at.file, "utf8");

        expect(await at.run("config", "set", "models.apiKey=sk-123")).toBe(1);
        expect(at.said()).toContain(
            "`models.apiKey` looks like a secret, and a secret is not written into the config."
        );

        at.clear();
        expect(await at.run("config", "set", "policy.mode=auto")).toBe(1);
        expect(at.said()).toContain("haumea help policy");

        at.clear();
        expect(await at.run("config", "set", "pluginSettings.x.y=1")).toBe(1);
        expect(at.said()).toContain("haumea plugin set <name> key=value");
        expect(readFileSync(at.file, "utf8")).toBe(before);

        at.clear();
        expect(await at.run("config", "set")).toBe(1);
        expect(await at.run("config", "show")).toBe(1);
    });
});

describe("haumea source set", () => {
    it("writes a setting of one Source, checked by its kind", async () => {
        const at = await fresh();

        await at.run("source", "add", "webhook", "ci");
        at.clear();

        expect(await at.run("source", "set", "ci", "sender=jenkins")).toBe(0);
        expect(
            fieldsAt(
                fieldsAt(fieldsAt(at.read(), "sources"), "ci"),
                "settings"
            )["sender"]
        ).toBe("jenkins");
        expect(at.said()).toContain("Wrote sources.ci.settings.sender to");

        // A setting the kind does not take is refused by the kind, and the file is as it was.
        const before = readFileSync(at.file, "utf8");

        at.clear();
        expect(await at.run("source", "set", "ci", "sender=7")).toBe(1);
        expect(at.said()).toContain("Nothing was written.");
        expect(readFileSync(at.file, "utf8")).toBe(before);
    });

    it("names the Sources when the id is not one, and says what to give when words are missing", async () => {
        const at = await fresh();

        expect(await at.run("source", "set", "nope", "a=b")).toBe(1);
        expect(at.said()).toContain("No Source nope.");

        at.clear();
        expect(await at.run("source", "set", "console")).toBe(1);
        expect(at.said()).toContain("Say which Source and what to set");
    });
});
