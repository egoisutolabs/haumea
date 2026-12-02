// The work rules from the command line: `haumea policy rule` adds, shows, turns on and off, removes and tries a
// rule, and `haumea policy import|export` end a difference between the config file's Policy and the one in force.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { PolicyStore } from "@haumea/core/core/policy/store.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { home } from "./home.ts";

const withWebhook = async () => {
    const at = home();

    await at.run("init");
    await at.run("source", "add", "webhook", "ci");
    at.clear();

    return at;
};

const filePolicy = (at: ReturnType<typeof home>) =>
    Schema.decodeUnknownSync(PolicyConfig)(at.read()["policy"]);

/** What the first start does: the Policy of the config file becomes revision 1 of the state. */
const firstStart = async (at: ReturnType<typeof home>) => {
    const state = sqliteAt(join(at.directory, "state", "haumea.db"));

    await Effect.runPromise(
        Effect.flatMap(PolicyStore, (store) => store.seed(filePolicy(at))).pipe(
            Effect.provide(state)
        )
    );

    return () =>
        Effect.runPromise(
            Effect.flatMap(PolicyStore, (store) => store.current).pipe(
                Effect.provide(state)
            )
        );
};

const ADD = [
    "policy",
    "rule",
    "add",
    "failed-build",
    "--when",
    "source=ci",
    "signal=failing",
    "meta.branch=main",
    "--title",
    "Failed build triage",
    "--instruction",
    "A build failed. Find the probable cause.",
];

describe("haumea policy rule", () => {
    it("adds a rule to the config file before the first start, with the Policy's own fields", async () => {
        const at = await withWebhook();

        expect(await at.run("policy", "rule", "list")).toBe(0);
        expect(at.said()).toContain(
            "No work rule, so haumea starts no work by itself"
        );
        expect(at.said()).toContain("haumea policy rule add <id> --when");

        at.clear();
        expect(await at.run(...ADD)).toBe(0);
        expect(at.said()).toContain(
            `Changed the Policy in ${at.file}: added the rule failed-build (on): when source=ci signal=failing meta.branch=main.`
        );
        // The first config's mode is observe: the rule starts nothing yet, and the command says how to change that.
        expect(at.said()).toContain("haumea policy mode auto");
        expect(filePolicy(at).rules).toEqual([
            {
                id: "failed-build",
                name: "Failed build triage",
                enabled: true,
                instruction: "A build failed. Find the probable cause.",
                when: {
                    source: "ci",
                    signal: "failing",
                    meta: { branch: "main" },
                },
            },
        ]);

        at.clear();
        await at.run("policy", "rule", "list");
        expect(at.said()).toContain(
            '  failed-build  on   when source=ci signal=failing meta.branch=main  "Failed build triage"'
        );
        at.clear();
        await at.run("policy", "rule", "show", "failed-build");
        expect(at.said()).toBe(
            "failed-build: Failed build triage\n  on\n  when: source=ci signal=failing meta.branch=main\n  instruction: A build failed. Find the probable cause."
        );
        at.clear();
        await at.run("policy");
        expect(at.said()).toContain(
            "rules: failed-build (haumea policy rule list shows each)"
        );
    });

    it("takes the `when` as one JSON object, a list of values, tools, and --disabled before a condition", async () => {
        const at = await withWebhook();

        expect(
            await at.run(
                "policy",
                "rule",
                "add",
                "pages",
                "--when",
                '{"source": ["ci", "ops-*"], "row": "events"}',
                "--tools",
                "builds_*,pager_ack",
                "--disabled"
            )
        ).toBe(0);
        expect(
            await at.run(
                "policy",
                "rule",
                "add",
                "any",
                "--disabled",
                "source=ci,cd"
            )
        ).toBe(0);
        expect(await at.run("policy", "rule", "add", "open")).toBe(0);
        expect(at.said()).toContain(
            "added the rule open (on): when any event (the assessor decides)."
        );

        const [pages, any, open] = filePolicy(at).rules;

        expect(pages).toMatchObject({
            id: "pages",
            name: "pages",
            enabled: false,
            when: { source: ["ci", "ops-*"], row: "events" },
            tools: ["builds_*", "pager_ack"],
        });
        expect(any).toMatchObject({
            enabled: false,
            when: { source: ["ci", "cd"] },
        });
        expect(open).not.toHaveProperty("when");
    });

    it.each([
        [
            ["add", "x", "--when", "sourse=ci"],
            "`sourse` is not a condition of `when`: source, row, signal or meta.<key>.",
        ],
        [
            ["add", "x", "--when", "source"],
            "`source` is not a condition: write key=value, such as source=ci.",
        ],
        [
            ["add", "x", "--when", "signal=red"],
            'The `when` has a mistake: `signal` must be one of "failing", "recovered", "none".',
        ],
        [
            ["add", "x", "--when", '{"source": "ci", "branch": "main"}'],
            "`branch` is not a field of the `when`.",
        ],
        [
            ["add", "x", "--when", "{source: ci}"],
            "The value of `--when` is not JSON: {source: ci}.",
        ],
        [
            ["add", "x", "--when", '{"source": "ci"}', "row=events"],
            "Give `--when` one JSON object, or key=value words, not both.",
        ],
        [
            ["add", "Failed Build"],
            '"Failed Build" cannot be the id of a rule: an id is lower-case letters, digits, `_` and `-`',
        ],
        [["show", "nope"], "No rule nope: the Policy has no work rule."],
        [["enable"], "The <id> is missing: haumea policy rule enable <id>"],
        [
            ["frob", "x"],
            "`haumea policy rule` has no form that starts with `frob`. It starts with: list, show, add, enable, disable, remove or test.",
        ],
        [
            ["test", "ci"],
            "The <event json> is missing: haumea policy rule test <source> '<event json>'",
        ],
    ])("says what is wrong with %j in plain words", async (words, line) => {
        const at = await withWebhook();
        const before = readFileSync(at.file, "utf8");

        expect(await at.run("policy", "rule", ...words)).toBe(1);
        expect(at.said()).toContain(line);
        expect(at.said()).not.toMatch(/SchemaError| {4}at /);
        expect(readFileSync(at.file, "utf8")).toBe(before);
    });

    it("refuses a second rule of one id, and names the rules for one that is not there", async () => {
        const at = await withWebhook();

        await at.run(...ADD);
        at.clear();
        expect(await at.run(...ADD)).toBe(1);
        expect(at.said()).toBe(
            "There is a rule failed-build already. Remove it first: haumea policy rule remove failed-build, or turn it on or off: haumea policy rule enable|disable failed-build"
        );
        at.clear();
        expect(await at.run("policy", "rule", "remove", "nope")).toBe(1);
        expect(at.said()).toBe("No rule nope. The rules: failed-build.");
    });

    it("turns a rule off and on and removes it as new revisions after the first start, and leaves the file alone", async () => {
        const at = await withWebhook();

        await at.run(...ADD);

        const current = await firstStart(at);
        const before = readFileSync(at.file, "utf8");

        at.clear();
        expect(await at.run("policy", "rule", "disable", "failed-build")).toBe(
            0
        );
        expect(at.said()).toContain(
            "Saved the Policy as revision 2: the rule failed-build is now off (it was on). It holds at once"
        );
        expect((await current()).policy.rules[0]?.enabled).toBe(false);

        at.clear();
        await at.run("policy", "rule", "disable", "failed-build");
        expect(at.said()).toContain("the rule failed-build was off already.");
        await at.run("policy", "rule", "enable", "failed-build");
        expect((await current()).policy.rules[0]?.enabled).toBe(true);

        at.clear();
        expect(
            await at.run(
                "policy",
                "rule",
                "add",
                "deploys",
                "--when",
                "source=ci"
            )
        ).toBe(0);
        expect(at.said()).toContain("Saved the Policy as revision 5");
        expect(await at.run("policy", "rule", "remove", "failed-build")).toBe(
            0
        );
        expect((await current()).policy.rules.map((rule) => rule.id)).toEqual([
            "deploys",
        ]);
        expect(readFileSync(at.file, "utf8")).toBe(before);

        at.clear();
        await at.run("policy", "rule", "list");
        expect(at.said()).toContain("Work rules of the Policy revision 6, in");
    });
});

describe("haumea policy rule test", () => {
    it("says what the gate and each rule decide for an event, and changes nothing", async () => {
        const at = await withWebhook();

        await at.run(...ADD.slice(0, 7));
        await at.run("policy", "rule", "add", "old", "--disabled");

        const before = readFileSync(at.file, "utf8");
        const event = '{"sender": "jenkins", "signal": "failing"}';

        at.clear();
        expect(await at.run("policy", "rule", "test", "ci", event)).toBe(0);
        expect(at.said()).toBe(
            [
                "Event on ci: row events, sender jenkins (a machine), not addressed to haumea, signal failing.",
                "Mode: observe.",
                "Gate: This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins",
                "Rules:",
                "  failed-build: matches: every condition of its `when` holds. It starts no work: the gate refuses the event before any rule.",
                "  old: off. Enable it: haumea policy rule enable old",
                "Result: No work would start. This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins",
                "Nothing was run and nothing was stored.",
            ].join("\n")
        );

        await at.run("policy", "bot", "ci", "jenkins");
        at.clear();
        await at.run("policy", "rule", "test", "ci", event);
        expect(at.said()).toContain(
            "Result: No work would start. The accept mode of the Policy is observe"
        );

        await at.run("policy", "mode", "auto");
        at.clear();
        await at.run("policy", "rule", "test", "ci", event);
        expect(at.said()).toContain(
            "Gate: admitted as an event nobody asked for (inferred): its sender is on the bots list."
        );
        expect(at.said()).toContain(
            "Result: An accept of the assessor (the model) would open a Ticket under the rule failed-build."
        );

        at.clear();
        await at.run(
            "policy",
            "rule",
            "test",
            "ci",
            '{"sender": "jenkins", "meta": {"branch": "main"}}'
        );
        expect(at.said()).toContain(
            "  failed-build: does not match: `signal` is failing, and this event has no signal."
        );
        expect(at.said()).toContain(
            "jenkins (a machine), not addressed to haumea, no signal, branch main."
        );

        // A person who addresses haumea needs no rule.
        await at.run("policy", "allow", "ci", "alice");
        at.clear();
        await at.run(
            "policy",
            "rule",
            "test",
            "ci",
            '{"sender": "alice", "person": true, "addressed": true}'
        );
        expect(at.said()).toContain(
            "sender alice (a person), addressed to haumea"
        );
        expect(at.said()).toContain("a person's request needs no rule.");

        const after = Schema.decodeUnknownSync(PolicyConfig)(
            JSON.parse(before).policy
        );

        expect(filePolicy(at).rules).toEqual(after.rules);
    });

    it.each([
        [["nowhere", "{}"], "No Source nowhere. The Sources: console, ci."],
        [["ci", "{sender}"], "The event is not JSON: {sender}."],
        [
            ["ci", '{"sendr": "jenkins"}'],
            "The event has a mistake: `sendr` is not a field of the event. Did you mean `sender`?",
        ],
        [["ci", "{}", "more"], "`more` is one word too many"],
    ])("says what is wrong with %j", async (words, line) => {
        const at = await withWebhook();

        expect(await at.run("policy", "rule", "test", ...words)).toBe(1);
        expect(at.said()).toContain(line);
    });
});

describe("the config file's Policy after the first start", () => {
    const edited = async () => {
        const at = await withWebhook();
        const current = await firstStart(at);

        at.edit((config) => ({
            ...config,
            policy: {
                ...filePolicy(at),
                mode: "auto",
                rules: [
                    {
                        id: "failed-build",
                        name: "Failed build triage",
                        enabled: true,
                        instruction: "Triage.",
                        when: { source: "ci" },
                    },
                ],
            },
        }));
        at.clear();

        return { at, current };
    };

    it("says in the warning which two commands end it", async () => {
        const { at } = await edited();

        await at.run("secret", "set", "CI_SECRET");

        for (const words of [["policy"], ["doctor", "--offline"]]) {
            at.clear();
            await at.run(...words);
            expect(at.said()).toContain(
                `The \`policy\` in ${at.file} is not in force: haumea read it at its first start only, and the Policy is now revision 1 in the state. To put the file's Policy in force: \`haumea policy import\` (it shows the difference, and saves a new revision with \`--yes\`). To keep the Policy in force and write it back to the file: \`haumea policy export\`. Either one ends this warning.`
            );
            expect(at.said()).toContain("on the dashboard's Policy page");
        }
    });

    it("import shows the difference and changes nothing without --yes, then makes the file's Policy a new revision", async () => {
        const { at, current } = await edited();

        expect(await at.run("policy", "import")).toBe(1);
        expect(at.said()).toBe(
            [
                `The \`policy\` in ${at.file} against the Policy in force (revision 1) (+ added, - removed, ~ changed):`,
                "  mode: observe → auto",
                "  rules: + failed-build",
                "Nothing was changed. To make the file's Policy revision 2: haumea policy import --yes",
            ].join("\n")
        );
        expect((await current()).revision).toBe(1);

        at.clear();
        expect(await at.run("policy", "import", "--yes")).toBe(0);
        expect(at.said()).toContain("  rules: + failed-build");
        expect(at.said()).toContain(
            `Saved the Policy as revision 2: the \`policy\` of ${at.file} is in force.`
        );
        expect((await current()).policy).toMatchObject({
            mode: "auto",
            rules: [{ id: "failed-build" }],
        });

        at.clear();
        await at.run("policy");
        expect(at.said()).not.toContain("is not in force");
        at.clear();
        await at.run("policy", "import");
        expect(at.said()).toContain("Nothing to import.");
    });

    it("export writes the Policy in force back to the file, and the warning ends", async () => {
        const { at, current } = await edited();

        await at.run("policy", "bot", "ci", "jenkins");
        at.clear();
        expect(await at.run("policy", "export")).toBe(0);
        expect(at.said()).toBe(
            [
                `Wrote the Policy in force (revision 2) to \`policy\` in ${at.file}. What that changed in the file (+ added, - removed, ~ changed):`,
                "  mode: auto → observe",
                "  rules: - failed-build",
                "  bots of ci: + jenkins",
                "The Policy in force did not change. The file is a copy: change the Policy with the `haumea policy` commands or on the dashboard's Policy page.",
            ].join("\n")
        );
        expect(filePolicy(at)).toEqual((await current()).policy);
        expect((await current()).revision).toBe(2);

        at.clear();
        await at.run("policy");
        expect(at.said()).not.toContain("is not in force");
        at.clear();
        await at.run("policy", "export");
        expect(at.said()).toContain("Nothing to export.");
    });

    it("has nothing to import or export before the first start", async () => {
        const at = await withWebhook();

        for (const verb of ["import", "export"]) {
            at.clear();
            expect(await at.run("policy", verb)).toBe(0);
            expect(at.said()).toContain(
                `the file's Policy is the one in force and there is nothing to ${verb}.`
            );
        }
    });

    it("refuses a file Policy that does not fit the config, and stores nothing", async () => {
        const { at, current } = await edited();

        at.edit((config) => ({
            ...config,
            policy: {
                ...filePolicy(at),
                sources: {
                    ...filePolicy(at).sources,
                    gone: { allowed: [], bots: [], admission: {} },
                },
            },
        }));
        at.clear();
        expect(await at.run("policy", "import", "--yes")).toBe(1);
        expect(at.said()).toContain(
            "The Policy names Sources that are not configured: gone"
        );
        expect((await current()).revision).toBe(1);
    });
});
