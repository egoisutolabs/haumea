// Tests that Source kinds own setup for bundled and third-party instances.
import { expect, it } from "vitest";
import { fieldsAt } from "../../src/cli/setup-file.ts";
import { sourceHome } from "./home.ts";

const CUSTOM = `export default (h) => h.source({
    kind: "pager", description: "A team's pager", settings: h.anySettings,
    secret: s => s.secret, receive: () => h.Effect.sync(() => ({ thread: "alerts", text: "Help" })),
    setup: (prefix) => ({
        settings: { secret: "env:" + prefix + "_KEY", path: "/pager/inbox" },
        policy: { allowed: [], bots: [], admission: { alerts: { unlistedUnaddressed: "inferred" } } },
        people: false, next: "Point the pager at <route>."
    })
});`;

it("writes a third-party kind's settings and Policy and shows its secret and next step", async () => {
    const at = await sourceHome();
    at.plugin(CUSTOM);
    await at.run("add", "pager", "ops-pager");
    expect(fieldsAt(at.config(), "sources")["ops-pager"]).toEqual({
        kind: "pager",
        settings: { secret: "env:OPS_PAGER_KEY", path: "/pager/inbox" },
    });
    expect(
        fieldsAt(fieldsAt(at.config(), "policy"), "sources")["ops-pager"]
    ).toEqual({
        allowed: [],
        bots: [],
        admission: { alerts: { unlistedUnaddressed: "inferred" } },
    });
    expect(at.said()).toContain("haumea secret set OPS_PAGER_KEY");
    expect(at.said()).toContain(
        "Point the pager at https://<your host>/sources/ops-pager."
    );
    expect(at.said()).not.toContain("Nobody may ask");
});

it("calls a wrong field of a kind's setup a field of the setup, not a key of the config, and writes nothing", async () => {
    const at = await sourceHome();
    const before = at.config();

    at.plugin(CUSTOM.replace("people: false,", "people: false, nxt: 1,"));

    await expect(at.run("add", "pager", "ops-pager")).rejects.toThrow(
        [
            "The `setup` of the Source kind \"pager\" has a mistake: `nxt` is not a field of a kind's setup. Did you mean `next`? The fields of a kind's setup are: settings, policy, people, machines, next, example.",
            "This is a fault of the plugin that gives the kind, not of your config.",
        ].join("\n")
    );
    expect(at.config()).toEqual(before);
});

it("loads an explicitly configured file and forwards setup from defineSource", async () => {
    const at = await sourceHome();
    at.plugin(
        CUSTOM.replace("h.source", "h.defineSource").replace(
            "settings: h.anySettings,",
            'settings: h.anySettings, make: () => ({ scope: () => ({ listened: true, observed: true }), notes: "pager" }),'
        )
    );
    at.write({ ...at.config(), plugins: ["./plugins/custom.mjs"] });
    await at.run("add", "pager");
    expect(fieldsAt(at.config(), "sources")["pager"]).toMatchObject({
        settings: { secret: "env:PAGER_KEY" },
    });
});

it("gives a loaded kind without setup empty settings and generic instructions", async () => {
    const at = await sourceHome();
    at.plugin(
        'export default (h) => h.source({ kind: "plain", description: "Plain", settings: h.anySettings });'
    );
    await at.run("add", "plain");
    expect(fieldsAt(at.config(), "sources")["plain"]).toEqual({
        kind: "plain",
        settings: {},
    });
    expect(at.said()).toContain(
        '"plain" is a plugin\'s kind: put its settings in the config'
    );
    expect(at.said()).toContain("haumea policy allow plain");
});

it("lists loaded kinds for an unknown kind and changes nothing", async () => {
    const at = await sourceHome();
    at.plugin(CUSTOM);
    const before = at.read();
    await expect(at.run("add", "missing")).rejects.toThrow(
        /Unknown Source kind.*Known kinds:.*console.*teams.*pager/
    );
    expect(at.read()).toBe(before);
});

it.each([
    CUSTOM.replace("people: false", 'people: "yes"'),
    CUSTOM.replace('"inferred"', '"anything"'),
    CUSTOM.replace('secret: "env:" + prefix + "_KEY"', "secret: undefined"),
])("refuses invalid setup before writing the config", async (plugin) => {
    const at = await sourceHome();
    at.plugin(plugin);
    const before = at.read();
    await expect(at.run("add", "pager")).rejects.toThrow();
    expect(at.read()).toBe(before);
});

it("leaves a kind without setup ready for manual settings without guessing its URL", async () => {
    const at = await sourceHome();
    at.plugin(
        'export default h => h.source({ kind: "plain", description: "Plain", settings: h.Schema.Struct({ secret: h.Schema.String }), secret: s => s.secret, receive: () => h.Effect.sync(() => ({ thread: "alerts", text: "Help" }) )});'
    );
    await at.run("add", "plain");
    expect(fieldsAt(at.config(), "sources")["plain"]).toEqual({
        kind: "plain",
        settings: {},
    });
    expect(at.said()).toContain("put its settings in the config");
    expect(at.said()).not.toContain("https://<your host>");
});
