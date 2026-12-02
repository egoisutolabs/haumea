// A webhook Source as a new operator sets it up: the request to copy after `source add`, and the bots list for a
// sender that is a machine, with the note of `policy allow` that points to it.
import { Schema } from "effect";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { describe, expect, it } from "vitest";
import { home } from "./home.ts";

const withWebhook = async () => {
    const at = home();

    await at.run("init");
    at.clear();
    expect(await at.run("source", "add", "webhook", "ci")).toBe(0);

    return at;
};

const policyOf = (at: Awaited<ReturnType<typeof withWebhook>>) =>
    Schema.decodeUnknownSync(PolicyConfig)(at.read()["policy"]);

describe("a webhook Source and its machine senders", () => {
    it("prints one curl line for a test event that fits the starting templates", async () => {
        const at = await withWebhook();

        expect(at.said()).toContain(
            `curl -X POST http://127.0.0.1:3978/sources/ci -H "x-haumea-token: $CI_SECRET" -H "content-type: application/json" -d '{"thread":"test","text":"A test event."}'`
        );
        expect(at.said()).toContain("the secret CI_SECRET");
    });

    it("prints no request for a kind that gives none", async () => {
        const at = home();

        await at.run("init");
        at.clear();
        expect(await at.run("source", "add", "teams", "ops")).toBe(0);
        expect(at.said()).not.toContain("curl");
    });

    it("puts a machine sender on the bots list of a Source, shows it, and takes it off", async () => {
        const at = await withWebhook();

        expect(
            await at.run("policy", "bot", "ci", "jenkins", "Build", "server")
        ).toBe(0);
        expect(policyOf(at).sources["ci"]?.bots).toEqual([
            { id: "jenkins", name: "Build server" },
        ]);
        expect(policyOf(at).sources["ci"]?.allowed).toEqual([]);

        at.clear();
        await at.run("policy");
        expect(at.said()).toContain("bots of ci: Build server (jenkins)");

        expect(await at.run("policy", "unbot", "ci", "jenkins")).toBe(0);
        expect(policyOf(at).sources["ci"]?.bots).toEqual([]);

        at.clear();
        expect(await at.run("policy", "unbot", "ci", "jenkins")).toBe(1);
        expect(at.said()).toBe("jenkins is not a bot of ci. Its bots: none.");
    });

    it("says how `policy bot` is used", async () => {
        const at = home();

        expect(await at.run("policy", "bot", "--help")).toBe(0);
        expect(at.said()).toContain("haumea policy bot <source> <id> [name]");
        at.clear();
        expect(await at.run("help", "policy")).toBe(0);
        expect(at.said()).toContain("haumea policy unbot <source> <id>");
    });

    it("notes after `policy allow` on a Source of machines that the bots list is the one to use", async () => {
        const at = await withWebhook();

        at.clear();
        expect(await at.run("policy", "allow", "ci", "jenkins")).toBe(0);
        expect(at.said()).toContain(
            "Note: ci is a webhook Source, and its events come from machines."
        );
        expect(at.said()).toContain("haumea policy bot ci jenkins");
    });

    it("adds no such note for a Source that people write on", async () => {
        const at = home();

        await at.run("init");
        await at.run("source", "add", "teams", "ops");
        at.clear();
        expect(await at.run("policy", "allow", "ops", "u-1")).toBe(0);
        expect(at.said()).not.toContain("Note:");
    });

    it("notes after `policy bot` that the Source names no sender yet, and no longer when its settings have one", async () => {
        const at = await withWebhook();

        at.clear();
        expect(await at.run("policy", "bot", "ci", "jenkins")).toBe(0);
        expect(at.said()).toContain(
            'Note: ci names no sender for its events (it has no `sender` in `sources.ci.settings`), so no event comes from jenkins yet and this entry matches none. Set `sender` to the template of the sender\'s id, such as "{sender}".'
        );

        at.edit((config) => {
            const sources = Schema.decodeUnknownSync(
                Schema.Record(
                    Schema.String,
                    Schema.Record(Schema.String, Schema.Json)
                )
            )(config["sources"]);

            return {
                ...config,
                sources: {
                    ...sources,
                    ci: {
                        ...sources["ci"],
                        settings: {
                            ...Object(sources["ci"]?.["settings"]),
                            sender: "{sender}",
                        },
                    },
                },
            };
        });
        at.clear();
        expect(await at.run("policy", "bot", "ci", "travis")).toBe(0);
        expect(at.said()).not.toContain("Note:");

        // A kind without such a setting, such as the console, gets no note.
        at.clear();
        expect(await at.run("policy", "bot", "console", "cron")).toBe(0);
        expect(at.said()).not.toContain("Note:");
    });
});
