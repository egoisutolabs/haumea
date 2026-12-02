// The note of `policy allow` for a Source whose senders are machines comes from the kind's own word
// (`setup().machines`), not from a guess: a kind that needs no person and allows nobody is not a machine kind
// until it says so.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { home } from "./home.ts";

const kind = (
    name: string,
    machines: boolean | undefined
) => `export default (h) => h.source({
    kind: "${name}",
    description: "A test kind.",
    settings: h.Schema.Struct({ secret: h.Schema.String }),
    secret: (settings) => settings.secret,
    setup: (prefix) => ({
        settings: { secret: \`env:\${prefix}_SECRET\` },
        policy: { allowed: [], bots: [], admission: {} },
        people: false,
        ${machines === undefined ? "" : `machines: ${machines},`}
        next: "Send events to <route>.",
    }),
    receive: () => h.Effect.sync(() => ({ thread: "t", text: "x" })),
});`;

const withKinds = async () => {
    const at = home();

    await at.run("init");
    mkdirSync(join(at.directory, "plugins"), { recursive: true });
    writeFileSync(
        join(at.directory, "plugins", "probe.mjs"),
        kind("probe", true)
    );
    writeFileSync(
        join(at.directory, "plugins", "quiet.mjs"),
        kind("quiet", undefined)
    );
    expect(await at.run("source", "add", "probe", "probes")).toBe(0);
    expect(await at.run("source", "add", "quiet", "silent")).toBe(0);
    at.clear();

    return at;
};

it("points to the bots list for a plugin's kind that says its senders are machines", async () => {
    const at = await withKinds();

    expect(await at.run("policy", "allow", "probes", "checker")).toBe(0);
    expect(at.said()).toContain(
        "Note: probes is a probe Source, and its events come from machines."
    );
    expect(at.said()).toContain("haumea policy bot probes checker");
});

it("adds no machine note for a kind that does not say so, whatever its starting Policy is", async () => {
    const at = await withKinds();

    expect(await at.run("policy", "allow", "silent", "checker")).toBe(0);
    expect(at.said()).not.toContain("come from machines");
    expect(at.said()).not.toContain("Note:");
});
