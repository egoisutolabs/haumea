// Tests of the Policy page's checks before a save: each change is a sentence a person can check, a change that
// removes a protection comes first, the tool rules say what they cover and which rule never applies, and a sample
// call or event gets the answer of the tool guard and of the gate under any Policy, with nothing run.
import { describe, expect, it } from "vitest";
import {
    NOT_A_POLICY,
    reviewOf,
    revisionsOf,
} from "../../src/admin/policy-review.ts";
import {
    NOT_AFFECTED,
    policyChanges,
} from "../../src/admin/policy-review/changes.ts";
import {
    globCovers,
    globsMeet,
    toolCoverage,
} from "../../src/admin/policy-review/coverage.ts";
import { TERMS } from "../../src/admin/policy-review/terms.ts";
import { tryCall, tryEvent } from "../../src/admin/policy-review/trial.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import type { StoredPolicy } from "../../src/core/policy/store.ts";

const base: PolicyConfig = {
    mode: "observe",
    rules: [
        {
            id: "failed-build",
            name: "Failed build",
            enabled: true,
            instruction: "Find why the build failed.",
            when: { source: "ci", signal: "failing" },
        },
    ],
    sources: {
        team: { allowed: [{ id: "U0", name: "Bo" }], bots: [], admission: {} },
        ci: {
            allowed: [],
            bots: [],
            admission: { "*": { unlistedUnaddressed: "inferred" } },
        },
    },
    tools: [
        { tool: "builds_*", tier: "read" },
        { tool: "builds_env", tier: "confirm" },
        { tool: "jira_create_issue", tier: "confirm" },
    ],
};

const texts = (after: PolicyConfig, before = base) =>
    policyChanges(before, after).map((entry) => entry.text);

const widening = (after: PolicyConfig, before = base) =>
    policyChanges(before, after)
        .filter((entry) => entry.widening)
        .map((entry) => entry.text);

const stored = (revision: number, policy: PolicyConfig): StoredPolicy => ({
    revision,
    version: `p${revision}`,
    by: "operator",
    at: revision,
    policy,
});

describe("what a save changes, as sentences", () => {
    it("says nothing when nothing changed", () => {
        expect(policyChanges(base, base)).toEqual([]);
    });

    it("names a tier change with the plain words of both tiers, and marks a protection that goes", () => {
        const after = {
            ...base,
            tools: [
                base.tools[0]!,
                { tool: "builds_env", tier: "auto" as const },
                base.tools[2]!,
            ],
        };

        expect(texts(after)).toEqual([
            "`builds_env`: asks a person each time → may run.",
        ]);
        expect(widening(after)).toHaveLength(1);

        // The other way a protection is added: it is a change, and not a widening.
        expect(widening(base, after)).toEqual([]);
        expect(texts(base, after)).toEqual([
            "`builds_env`: may run → asks a person each time.",
        ]);
    });

    it("names a moved rule with both positions and the rules it is now tried before", () => {
        const [all, env, jira] = base.tools;

        const after = { ...base, tools: [env!, all!, jira!] };

        expect(texts(after)).toEqual([
            "Tool rule `builds_env` (asks a person each time) moved from position 2 to 1: it is now tried before `builds_*`.",
        ]);
        // It now asks where `builds_*` let the call read: stricter, so no widening.
        expect(widening(after)).toEqual([]);

        // Back again the permissive rule comes first for the same tool: that removes the question.
        expect(texts(base, after)).toEqual([
            "Tool rule `builds_*` (may read) moved from position 2 to 1: it is now tried before `builds_env`.",
        ]);
        expect(widening(base, after)).toHaveLength(1);
    });

    it("does not call a move past a rule for other tools a widening", () => {
        const [all, env, jira] = base.tools;

        expect(widening({ ...base, tools: [all!, jira!, env!] })).toEqual([]);
    });

    it("names a new rule with its place, a removed one with what decides its calls now, and changed conditions", () => {
        const after: PolicyConfig = {
            ...base,
            tools: [
                { tool: "deploy_*", tier: "deny" },
                { tool: "builds_*", args: { job: "*-staging" }, tier: "read" },
                { tool: "builds_env", tier: "confirm" },
            ],
        };

        const changes = policyChanges(base, after);

        expect(changes.map((entry) => entry.text)).toEqual([
            "New tool rule at position 1: `deploy_*`, never.",
            "`builds_*`: it now matches only calls with `job=*-staging` (before: any arguments).",
            "Tool rule `jira_create_issue` (asks a person each time) removed: a later rule that matches decides its calls, and with none they do not run.",
        ]);
        // No rule is left for the tool, so its calls do not run: nothing is let through.
        expect(changes.some((entry) => entry.widening)).toBe(false);

        // A pattern typed over in place is one change of that rule. The question it asked is gone for the old
        // tool, so it is marked.
        expect(
            policyChanges(base, {
                ...base,
                tools: [
                    base.tools[0]!,
                    base.tools[1]!,
                    { tool: "deploy_*", tier: "deny" },
                ],
            })
        ).toEqual([
            {
                section: "tools",
                text: "Tool rule 3: `jira_create_issue` (asks a person each time) is now `deploy_*` (never).",
                widening: true,
            },
        ]);
        expect(changes.every((entry) => entry.section === "tools")).toBe(true);
    });

    it("marks a new or a removed rule by what decided its calls before, and what decides them after", () => {
        const [all, env, jira] = base.tools;

        // A question before a call that ran freely adds a protection.
        expect(
            policyChanges(base, {
                ...base,
                tools: [
                    {
                        tool: "builds_echo",
                        args: { text: "x" },
                        tier: "confirm",
                    },
                    ...base.tools,
                ],
            })
        ).toEqual([
            {
                section: "tools",
                text: "New tool rule at position 1: `builds_echo` when `text=x`, asks a person each time.",
                widening: false,
            },
        ]);

        // A new rule behind one that takes all of its calls changes nothing, and says so.
        expect(
            policyChanges(base, {
                ...base,
                tools: [...base.tools, { tool: "builds_run", tier: "auto" }],
            })
        ).toEqual([
            {
                section: "tools",
                text: "New tool rule at position 4: `builds_run`, may run. It never applies: rule 1, `builds_*`, always matches first.",
                widening: false,
            },
        ]);

        // The question goes, and a rule that lets the call run decides it now.
        expect(
            policyChanges(
                { ...base, tools: [env!, all!, jira!] },
                { ...base, tools: [all!, jira!] }
            )
        ).toEqual([
            {
                section: "tools",
                text: "Tool rule `builds_env` (asks a person each time) removed: rule 1, `builds_*` (may read), decides its calls now.",
                widening: true,
            },
        ]);
    });

    it("marks a rule that lets more calls run: conditions dropped, a wider pattern, a new permissive rule", () => {
        const narrow: PolicyConfig = {
            ...base,
            tools: [{ tool: "builds_run", args: { job: "a" }, tier: "auto" }],
        };

        expect(
            widening(
                { ...base, tools: [{ tool: "builds_run", tier: "auto" }] },
                narrow
            )
        ).toEqual([
            "`builds_run`: it now matches calls with any arguments (before: `job=a`).",
        ]);
        expect(
            widening(
                {
                    ...base,
                    tools: [
                        { tool: "builds_*", args: { job: "a" }, tier: "auto" },
                    ],
                },
                narrow
            )
        ).toEqual([
            "Tool rule 1: `builds_run` when `job=a` (may run) is now `builds_*` when `job=a` (may run).",
        ]);
        expect(
            widening({
                ...base,
                tools: [...base.tools, { tool: "mail_send", tier: "auto" }],
            })
        ).toEqual(["New tool rule at position 4: `mail_send`, may run."]);
    });

    it("names a person who may now ask with the name and the id, first, and a person who may no longer", () => {
        const after: PolicyConfig = {
            ...base,
            mode: "off",
            sources: {
                ...base.sources,
                team: {
                    allowed: [{ id: "U1", name: "Ana" }],
                    bots: [{ id: "ci-bot" }],
                    admission: {},
                },
            },
        };

        const changes = policyChanges(base, after);

        expect(changes.map((entry) => [entry.widening, entry.text])).toEqual([
            [
                true,
                "Ana (`U1`) may now ask haumea for work on team, and approve its tool calls there.",
            ],
            [
                true,
                "Messages of the machine sender `ci-bot` on team are now judged against the work rules.",
            ],
            [
                false,
                "Accept mode observe → off: haumea starts work only when an allowed person asks.",
            ],
            [
                false,
                "Bo (`U0`) may no longer ask haumea for work on team. Work this person asked for makes no more tool calls.",
            ],
        ]);
    });

    it("says what haumea will start when the mode becomes auto, by the work rules that are on", () => {
        expect(texts({ ...base, mode: "auto" })).toEqual([
            "Accept mode observe → auto: haumea will start work by itself that a work rule allows: `failed-build`.",
        ]);
        expect(widening({ ...base, mode: "auto" })).toHaveLength(1);
        expect(texts({ ...base, mode: "auto", rules: [] })).toContain(
            "Accept mode observe → auto: haumea may start work by itself. No work rule is on, so nothing starts until one is."
        );
        expect(
            texts({ ...base, mode: "observe" }, { ...base, mode: "auto" })
        ).toEqual([
            "Accept mode auto → observe: haumea starts no work by itself; it records what it would start. Work it started by itself makes no more tool calls.",
        ]);
    });

    it("names each change of a work rule, and marks what lets it do more", () => {
        const [rule] = base.rules;

        const after: PolicyConfig = {
            ...base,
            rules: [
                {
                    ...rule!,
                    name: "Red build",
                    instruction: "Fix it.",
                    when: { source: "ci" },
                    tools: ["jira_create_issue"],
                },
                {
                    id: "alerts",
                    name: "Alerts",
                    enabled: false,
                    instruction: "Triage.",
                },
            ],
        };

        expect(
            policyChanges(base, after).map((entry) => [
                entry.widening,
                entry.text,
            ])
        ).toEqual([
            [
                true,
                "Work rule `failed-build`: what the agent is told to do changed.",
            ],
            [
                true,
                'Work rule `failed-build`: it is now only for events with `{"source":"ci"}`.',
            ],
            [
                true,
                "Work rule `failed-build`: its work may now run `jira_create_issue` without asking a person, where the tool's tier is auto.",
            ],
            [false, 'Work rule `failed-build`: its name is now "Red build".'],
            [
                false,
                "Work rule `alerts` added, off: it starts nothing until it is turned on.",
            ],
        ]);

        expect(
            texts({ ...base, rules: [{ ...rule!, enabled: false }] })
        ).toEqual([
            "Work rule `failed-build` turned off: no new work starts under it, and work it started makes no more tool calls.",
        ]);
        expect(texts({ ...base, rules: [] })).toEqual([
            "Work rule `failed-build` removed: no new work starts under it, and work it started makes no more tool calls.",
        ]);
        expect(
            widening(base, { ...base, rules: [{ ...rule!, enabled: false }] })
        ).toEqual([
            "Work rule `failed-build` turned on: haumea may start this work by itself when the accept mode is auto.",
        ]);
    });

    it("says what a message becomes in a place, by the answer it got before, also from the row of every place", () => {
        const after: PolicyConfig = {
            ...base,
            sources: {
                ...base.sources,
                team: {
                    ...base.sources["team"]!,
                    admission: { support: { unlistedAddressed: "explicit" } },
                },
                ci: { ...base.sources["ci"]!, admission: {} },
            },
        };

        expect(
            policyChanges(base, after).map((entry) => [
                entry.widening,
                entry.text,
            ])
        ).toEqual([
            [
                true,
                "On team, in the place `support`: a message that mentions haumea from someone not on the list is now treated as a request (before: ignored).",
            ],
            [
                false,
                "On ci, in every place without a row of its own: any other message that does not mention haumea, or an event without a sender is now ignored (before: judged against the work rules).",
            ],
        ]);

        // A row that says what held anyway changes no answer: the review says so.
        expect(
            texts({
                ...base,
                sources: {
                    ...base.sources,
                    team: { ...base.sources["team"]!, admission: { ops: {} } },
                },
            })
        ).toEqual([
            "On team: the rows of the places changed, and every message gets the same answer as before.",
        ]);
    });

    it("names a Source that enters or leaves the Policy", () => {
        const { ci: _ci, ...rest } = base.sources;

        expect(texts({ ...base, sources: rest })).toEqual([
            "Source `ci` removed from the Policy: every message from it is ignored, and work asked for there makes no more tool calls.",
            "On ci, in every place without a row of its own: any other message that does not mention haumea, or an event without a sender is now ignored (before: judged against the work rules).",
        ]);
        expect(texts(base, { ...base, sources: rest })[1]).toBe(
            "Source `ci` added to the Policy: haumea now looks at its messages."
        );
    });
});

describe("what the tool rules cover", () => {
    const known = ["builds_echo", "builds_env", "docs_read", "script:cleanup"];

    it("lists the connected tools each rule matches, and the ones no rule names", () => {
        const coverage = toolCoverage(base, known);

        expect(coverage.rules.map((rule) => rule.matches)).toEqual([
            ["builds_echo", "builds_env"],
            ["builds_env"],
            [],
        ]);
        // `builds_env` is tried against the first rule before the second.
        expect(coverage.rules.map((rule) => rule.first)).toEqual([
            ["builds_echo", "builds_env"],
            [],
            [],
        ]);
        expect(coverage.uncovered).toEqual(["docs_read", "script:cleanup"]);
        expect(coverage.known).toEqual(known);
    });

    it("says which earlier rule always decides first, so a rule never applies", () => {
        const coverage = toolCoverage(base, known);

        expect(coverage.rules.map((rule) => rule.shadowedBy)).toEqual([
            undefined,
            1,
            undefined,
        ]);
    });

    it("does not call a rule shadowed when the earlier one has conditions it does not share", () => {
        const policy: PolicyConfig = {
            ...base,
            tools: [
                { tool: "builds_*", args: { job: "*-staging" }, tier: "auto" },
                {
                    tool: "builds_run",
                    args: { job: "a-staging" },
                    tier: "deny",
                },
                {
                    tool: "builds_run",
                    args: { job: "a-staging" },
                    tier: "confirm",
                },
                { tool: "builds_run", args: { other: "1" }, tier: "confirm" },
                { tool: "files_read", args: { path: "docs/*" }, tier: "read" },
                { tool: "files_read", args: { path: "docs/**" }, tier: "read" },
                { tool: "files_read", args: { path: "docs/a" }, tier: "read" },
                { tool: "*", tier: "deny" },
                { tool: "x", args: { a: "b" }, tier: "auto" },
            ],
        };

        expect(
            toolCoverage(policy, known).rules.map((rule) => rule.shadowedBy)
        ).toEqual([
            undefined,
            // A rule that lets a call run does not cover a `deny` rule: `deny` matches values it does not.
            undefined,
            // `*-staging` of the first rule matches `a-staging`.
            1,
            // The first rule asks for a `job` that this rule does not: a call without one comes here.
            undefined,
            undefined,
            // `docs/*` stops at a `/`, so it does not decide every call of `docs/**`.
            undefined,
            5,
            undefined,
            8,
        ]);
    });

    it("does not count a rule for messages outside or for lessons as one that should match a tool", () => {
        const coverage = toolCoverage(
            {
                ...base,
                tools: [
                    { tool: "outreach:*", tier: "confirm" },
                    { tool: "lesson:team", tier: "auto" },
                    { tool: "nothing_*", tier: "read" },
                ],
            },
            known
        );

        expect(coverage.rules.map((rule) => rule.counted)).toEqual([
            false,
            false,
            true,
        ]);
    });

    it("compares patterns: one that holds another, and two that share a tool", () => {
        expect(globCovers("builds_*", "builds_env")).toBe(true);
        expect(globCovers("builds_*", "builds_*_x")).toBe(true);
        expect(globCovers("builds_env", "builds_*")).toBe(false);
        expect(globCovers("a*b", "a*")).toBe(false);
        expect(globsMeet("builds_*", "*_env")).toBe(true);
        expect(globsMeet("builds_*", "jira_*")).toBe(false);
        expect(globsMeet("a*c", "ab*")).toBe(true);
        expect(globsMeet("", "*")).toBe(true);
        expect(globsMeet("a", "")).toBe(false);
    });
});

describe("a sample tool call", () => {
    const policy: PolicyConfig = {
        ...base,
        tools: [
            { tool: "builds_run", args: { job: "*-staging" }, tier: "auto" },
            { tool: "builds_*", tier: "confirm" },
            { tool: "mail_send", tier: "deny" },
        ],
    };

    it("answers with the first rule that matches and its tier in plain words", () => {
        const verdict = tryCall(policy, {
            tool: "builds_run",
            args: { job: "web-staging" },
        });

        expect(verdict.answer).toBe("may run");
        expect(verdict.passes).toBe(true);
        expect(verdict.said).toContain(
            "Rule 1, `builds_run` when `job=*-staging`, is the first that matches: auto (may run)."
        );
        expect(verdict.steps).toEqual([]);
    });

    it("says which earlier rule names the tool and was passed over for the arguments", () => {
        const verdict = tryCall(policy, {
            tool: "builds_run",
            args: { job: "web-prod" },
        });

        expect(verdict.answer).toBe("asks a person each time");
        expect(verdict.said).toContain(
            "Rule 2, `builds_*`, is the first that matches"
        );
        expect(verdict.steps).toEqual([
            "Rule 1, `builds_run` when `job=*-staging`, names the tool, and its conditions do not match these arguments.",
        ]);
    });

    it("says never for a denied tool and for a tool no rule names: there is no default", () => {
        expect(tryCall(policy, { tool: "mail_send", args: {} })).toMatchObject({
            answer: "never",
            passes: false,
        });

        const unnamed = tryCall(policy, { tool: "docs_read", args: {} });

        expect(unnamed.passes).toBe(false);
        expect(unnamed.said).toBe(
            "No tool rule matches `docs_read` with these arguments, so the call does not run. There is no default."
        );
    });

    it("uses the guard's own matching: a value with a line break does not pass a rule that lets a call run", () => {
        expect(
            tryCall(policy, {
                tool: "builds_run",
                args: { job: "x\nweb-staging" },
            }).answer
        ).toBe("asks a person each time");
    });
});

describe("a sample event", () => {
    it("says that work would start under a rule in auto, and not in observe, with the gate's reason", () => {
        const event = { source: "ci", signal: "failing" as const };

        const observed = tryEvent(base, event);

        expect(observed.passes).toBe(false);
        expect(observed.answer).toBe("no work would start");
        expect(observed.said).toContain("observe");

        const auto = tryEvent({ ...base, mode: "auto" }, event);

        expect(auto.passes).toBe(true);
        expect(auto.said).toContain("failed-build");
        expect(auto.steps[0]).toContain("At the gate: admitted");
        expect(auto.steps[1]).toContain("Work rule `failed-build`: matches");
    });

    it("treats a message of an allowed person that mentions haumea as a request, and refuses a stranger", () => {
        const from = (sender: string) =>
            tryEvent(base, {
                source: "team",
                row: "ops",
                sender,
                person: true,
                addressed: true,
                text: "restart it",
            });

        expect(from("U0").passes).toBe(true);
        expect(from("U9")).toMatchObject({ passes: false });
        expect(from("U9").said).toContain("not on the allowed list of team");
    });

    it("judges a machine sender only when it is listed, and a follow-up by the open work", () => {
        const bot = { source: "team", sender: "ci-bot" };

        expect(tryEvent(base, bot).said).toContain("bots list");
        expect(
            tryEvent(base, {
                source: "team",
                sender: "U0",
                person: true,
                openWork: true,
                meta: { branch: "main" },
            }).passes
        ).toBe(true);
    });
});

describe("the review of a draft and the saved revisions", () => {
    it("holds the changes, what a save leaves alone, the coverage, the words, and a problem only when there is one", () => {
        const draft = { ...base, mode: "auto" as const };

        const review = reviewOf(
            stored(3, base),
            draft,
            ["builds_env"],
            undefined
        );

        expect(review.revision).toBe(3);
        expect(review.changes).toHaveLength(1);
        expect(review.unaffected).toBe(NOT_AFFECTED);
        expect(review.unaffected[0]).toContain("already runs is not stopped");
        expect(review.tools.rules).toHaveLength(3);
        expect(review.terms).toBe(TERMS);
        expect(review.problem).toBeUndefined();
        expect(
            reviewOf(stored(3, base), draft, [], "No Source x.").problem
        ).toBe("No Source x.");
        expect(NOT_A_POLICY).toContain("cannot read this as a Policy");
    });

    it("gives each tier and mode a plain name beside the term", () => {
        expect(TERMS.tiers.map((term) => [term.tier, term.name])).toEqual([
            ["read", "may read"],
            ["auto", "may run"],
            ["confirm", "asks a person each time"],
            ["deny", "never"],
        ]);
        expect(TERMS.modes.map((term) => term.mode)).toEqual([
            "off",
            "observe",
            "auto",
        ]);
    });

    it("says for each revision what its save changed against the one before, and nothing for the oldest", () => {
        const second = { ...base, mode: "auto" as const };

        const revisions = revisionsOf([stored(2, second), stored(1, base)]);

        expect(revisions[0]?.changes?.map((entry) => entry.text)).toEqual([
            "Accept mode observe → auto: haumea will start work by itself that a work rule allows: `failed-build`.",
        ]);
        expect(revisions[1]?.changes).toBeUndefined();
        expect(revisions[1]?.policy).toBe(base);
    });
});
