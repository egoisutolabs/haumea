// A plugin with settings (`haumea.configure`) makes its tools and its Source kinds with them. The commands that
// ask what a setup has build such a plugin as `haumea plugin check` does: `haumea source add` finds its kind, and
// `haumea policy` knows its tools. When its settings are not complete, the commands say that its parts are not
// known, and say nothing false about them. A plugin file that does not parse is one sentence, not a stack.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { home } from "./home.ts";

const BEACON = `export default (h) => h.configure({
    settings: h.Settings()("beacon", h.Schema.Struct({ apiUrl: h.Schema.String })),
    make: ({ apiUrl }) => ({
        sources: [h.source({
            kind: "beacon", description: "Incidents of Beacon at " + apiUrl, settings: h.anySettings,
            secret: (s) => s.secret, receive: () => h.Effect.sync(() => ({ thread: "INC-1", text: "An incident" })),
        })],
        tools: [h.tool({
            name: "beacon_incident", description: "Read an incident.", parameters: h.Schema.Struct({}),
            readOnly: true, run: () => h.Effect.sync(() => apiUrl),
        })],
    }),
});`;

const withBeacon = async (settings: boolean) => {
    const at = home();

    await at.run("init");
    mkdirSync(join(at.directory, "plugins"), { recursive: true });
    writeFileSync(join(at.directory, "plugins", "beacon.mjs"), BEACON);

    if (settings)
        at.edit((config) => ({
            ...config,
            pluginSettings: { beacon: { apiUrl: "https://beacon.example" } },
        }));

    at.clear();

    return at;
};

describe("a plugin with settings, for the commands that ask what a setup has", () => {
    it("lets `source add` add a kind the plugin makes with its settings", async () => {
        const at = await withBeacon(true);

        expect(await at.run("source", "add", "beacon", "incidents")).toBe(0);
        expect(at.read()["sources"]).toMatchObject({
            incidents: { kind: "beacon" },
        });
    });

    it("says that the plugin's kinds are not known while its settings are not complete", async () => {
        const at = await withBeacon(false);

        expect(await at.run("source", "add", "beacon", "incidents")).toBe(1);
        expect(at.said()).toContain('Unknown Source kind "beacon".');
        expect(at.said()).toContain(
            "The kinds of the plugin beacon are not known: it has settings that are not complete yet. See what is missing: haumea plugin settings beacon"
        );
    });

    it("says nothing against a tool rule for a tool the plugin makes with its settings", async () => {
        const at = await withBeacon(true);

        expect(await at.run("policy", "tool", "beacon_incident", "read")).toBe(
            0
        );
        expect(at.said()).not.toContain("Note:");

        // A rule that fits no tool of the built plugin still gets its note.
        at.clear();
        await at.run("policy", "tool", "bacon_*", "read");
        expect(at.said()).toContain(
            "(`bacon_*` read) matches no tool this setup can have."
        );
    });

    it("does not say that a rule matches no tool while a plugin's tools are not known", async () => {
        const at = await withBeacon(false);

        await at.run("policy", "tool", "beacon_incident", "read");
        expect(at.said()).not.toContain("matches no tool");
    });

    it("tells a plugin file that does not parse in one sentence, with no stack", async () => {
        const at = await withBeacon(true);

        writeFileSync(
            join(at.directory, "plugins", "beacon.mjs"),
            "export default (h) => h.plugin({ name: 'beacon', tools: [ });"
        );

        expect(await at.run("source", "add", "webhook", "events")).toBe(1);
        expect(at.said()).toMatch(/^The plugin .*beacon\.mjs did not load: /);
        expect(at.said()).not.toMatch(/\n\s+at .*\(.*:\d+:\d+\)/);
        expect(at.said()).not.toContain("new PluginError");
    });
});
