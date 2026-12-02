// What `haumea policy` says after a change: what changed, a note for an entry that changes nothing on its kind of
// Source, and a note for a tool rule that can never decide.
import { describe, expect, it } from "vitest";
import { home } from "./home.ts";

const withSource = async (kind: string, id: string) => {
    const at = home();

    await at.run("init");

    if (kind !== "console") await at.run("source", "add", kind, id);
    at.clear();

    return at;
};

describe("the note of `policy allow`, by the kind of the Source", () => {
    it("says for the console that its only person is the operator, not that its senders are machines", async () => {
        const at = await withSource("console", "console");

        expect(await at.run("policy", "allow", "console", "alice")).toBe(0);
        expect(at.said()).not.toContain("come from machines");
        expect(at.said()).toContain(
            "Note: a console Source knows one person only, with the id `operator`. No message comes from alice there, so this entry changes nothing. Take it off again: haumea policy disallow console alice"
        );
    });

    it("adds no note when the console's own person is allowed", async () => {
        const at = await withSource("console", "console");

        expect(await at.run("policy", "allow", "console", "operator")).toBe(0);
        expect(at.said()).not.toContain("Note:");
    });

    it.each(["teams", "github"])(
        "adds no note for a %s Source, which people write on",
        async (kind) => {
            const at = await withSource(kind, "ops");

            expect(await at.run("policy", "allow", "ops", "u-1")).toBe(0);
            expect(at.said()).not.toContain("Note:");
        }
    );

    it.each(["datadog", "webhook"])(
        "points to the bots list for a %s Source, whose senders are machines",
        async (kind) => {
            const at = await withSource(kind, "events");

            expect(await at.run("policy", "allow", "events", "jenkins")).toBe(
                0
            );
            expect(at.said()).toContain(
                `Note: events is a ${kind} Source, and its events come from machines.`
            );
            expect(at.said()).toContain("haumea policy bot events jenkins");
        }
    );
});

describe("what a change of the Policy says", () => {
    it("names the person, the sender, the rule and the mode, each with what it was before", async () => {
        const at = await withSource("webhook", "ci");
        const changed = `Changed the Policy in ${at.file}: `;

        await at.run("policy", "bot", "ci", "jenkins");
        expect(at.said()).toBe(
            `${changed}jenkins is now on the bots list of ci: its events are admitted as events of a machine.\nNote: ci names no sender for its events (it has no \`sender\` in \`sources.ci.settings\`), so no event comes from jenkins yet and this entry matches none. Set \`sender\` to the template of the sender's id, such as "{sender}".`
        );
        at.clear();
        await at.run("policy", "unbot", "ci", "jenkins");
        expect(at.said()).toBe(
            `${changed}jenkins is off the bots list of ci: its events are no longer admitted.`
        );
        at.clear();
        await at.run("policy", "allow", "console", "operator");
        expect(at.said()).toBe(
            `${changed}operator was on the allowed list of console already; the entry is written again.`
        );
        at.clear();
        await at.run("policy", "mode", "auto");
        expect(at.said()).toBe(
            `${changed}the mode is now auto (it was observe).`
        );
        at.clear();
        await at.run("mcp", "add", "builds", "https://mcp.example/mcp");
        at.clear();
        await at.run("policy", "tool", "builds_get_*", "read");
        expect(at.said()).toBe(
            `${changed}added the tool rule \`builds_get_*\` read.`
        );
        at.clear();
        await at.run("policy", "tool", "builds_get_*", "confirm");
        expect(at.said()).toBe(
            `${changed}the tool rule \`builds_get_*\` is now confirm (it was read). It keeps its place: rule 1 of 1.`
        );
        at.clear();
        await at.run("policy", "tool", "builds_get_*", "--remove");
        expect(at.said()).toBe(
            `${changed}removed the tool rule \`builds_get_*\` confirm.`
        );
    });

    it("says it for a Source that is added and for one that is removed, with the secret that stays", async () => {
        const at = await withSource("webhook", "ci");

        await at.run("source", "remove", "ci");
        expect(at.said()).toContain(
            `Removed the Source ci. Changed the Policy in ${at.file}: its part for the Source ci is removed.`
        );
        expect(at.said()).toContain(
            "Its secret CI_SECRET stays in the secrets file. Remove it when nothing else uses it: haumea secret remove CI_SECRET"
        );
    });
});

describe("a tool rule that can never decide", () => {
    const withServer = async () => {
        const at = await withSource("console", "console");

        await at.run("mcp", "add", "builds", "https://mcp.example/mcp");
        at.clear();

        return at;
    };

    it("gets a note when an earlier rule matches every tool it names, when it is stored and in `haumea policy`", async () => {
        const at = await withServer();

        await at.run("policy", "tool", "builds_e*", "confirm");
        at.clear();
        await at.run("policy", "tool", "builds_echo", "read");

        const note =
            "Note: rule 2 (`builds_echo` read) never decides: rule 1 (`builds_e*` confirm) is before it and matches every tool it names, and the first match wins.";

        expect(at.said()).toContain(note);
        at.clear();
        await at.run("policy");
        expect(at.said()).toContain(note);
    });

    it("gets a note when its pattern fits no tool server and no plugin tool of the setup", async () => {
        const at = await withServer();

        await at.run("policy", "tool", "bilds_*", "read");
        expect(at.said()).toContain(
            "Note: rule 1 (`bilds_*` read) matches no tool this setup can have. Its tools are named: builds_…. `haumea tools` lists the tools."
        );
    });

    it("gets no note when it can match a tool of a tool server, and none for a rule with arguments before it", async () => {
        const at = await withServer();

        await at.run("policy", "tool", "builds_*", "read");
        expect(at.said()).not.toContain("Note:");
        at.clear();
        await at.run("policy", "tool", "*", "deny");
        await at.run("policy");
        // The deny is first now, and it is the wide one: the rule after it never decides.
        expect(at.said()).toContain(
            "Note: rule 2 (`builds_*` read) never decides: rule 1 (`*` deny)"
        );
    });
});

describe("a tool rule whose tier changes", () => {
    it("keeps its place in the list, since the first match wins, and says which place", async () => {
        const at = await withSource("console", "console");

        await at.run("policy", "tool", "builds_echo", "read");
        await at.run("policy", "tool", "builds_*", "confirm");
        at.clear();
        expect(await at.run("policy", "tool", "builds_echo", "auto")).toBe(0);
        expect(at.said()).toContain(
            "the tool rule `builds_echo` is now auto (it was read). It keeps its place: rule 1 of 2."
        );
        at.clear();
        await at.run("policy");
        expect(at.said()).toMatch(
            / 1 {2}auto {5}builds_echo\n {3}2 {2}confirm {2}builds_\*/
        );

        // A deny still goes to the top, and says so.
        at.clear();
        await at.run("policy", "tool", "builds_*", "deny");
        expect(at.said()).toContain("A deny rule goes to the top of the list");
        at.clear();
        await at.run("policy");
        expect(at.said()).toMatch(/ 1 {2}deny {5}builds_\*/);
    });
});
