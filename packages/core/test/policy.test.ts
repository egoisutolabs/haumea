// Tests of the Policy gate, Mandate revalidation and tool tiers.
import { unruledToolsText } from "../src/app/layers.ts";
import { describe, expect, it } from "vitest";
import type { Mandate } from "../src/core/models/mandate.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import { type PolicyConfig } from "../src/core/policy/config.ts";
import {
    type GateResult,
    gate,
    mismatchesText,
} from "../src/core/policy/gate.ts";
import { revalidate } from "../src/core/policy/mandate.ts";
import {
    globMatches,
    toolRule,
    toolTier,
    unruledTools,
} from "../src/core/policy/tools.ts";
import { argumentFacts } from "../src/executor/guard.ts";

const policy: PolicyConfig = {
    mode: "observe",
    rules: [
        {
            id: "alerts",
            name: "Alert triage",
            enabled: true,
            instruction: "Triage alerts.",
        },
    ],
    sources: {
        teams: {
            allowed: [{ id: "alice", name: "Alice" }],
            bots: [{ id: "ci-bot" }],
            admission: { support: { unlistedAddressed: "explicit" } },
        },
        datadog: {
            allowed: [],
            bots: [],
            admission: { monitors: { unlistedUnaddressed: "inferred" } },
        },
    },
    tools: [
        { tool: "jenkins_build", args: { job: "*-staging" }, tier: "auto" },
        { tool: "jenkins_build", tier: "confirm" },
        { tool: "jira_delete_*", tier: "deny" },
    ],
};

const trigger = (patch: Partial<Trigger>): Trigger => ({
    id: "t1",
    source: "teams",
    threads: ["teams:c1:m1"],
    actor: { source: "teams", id: "alice", human: true },
    scope: { row: "ops", observed: false },
    text: "hello",
    channels: [],
    at: "2026-11-05T00:00:00Z",
    ...patch,
});

const strengthOf = (result: GateResult): string =>
    result._tag === "Admitted" ? result.strength : result.reason;

describe("gate", () => {
    it("admits an allowed person who mentions the agent as explicit", () => {
        expect(
            strengthOf(gate(policy, trigger({ addressed: "mention" }), false))
        ).toBe("explicit");
    });

    it("refuses an unlisted person who mentions the agent in a default row", () => {
        const bob = { source: "teams", id: "bob", human: true };

        expect(
            strengthOf(
                gate(
                    policy,
                    trigger({ actor: bob, addressed: "mention" }),
                    false
                )
            )
        ).toBe("not_allowed");
    });

    it("admits an unlisted person in a row whose cell is explicit", () => {
        const bob = { source: "teams", id: "bob", human: true };

        const result = gate(
            policy,
            trigger({
                actor: bob,
                addressed: "mention",
                scope: { row: "support", observed: false },
            }),
            false
        );

        expect(strengthOf(result)).toBe("explicit");
    });

    it("admits a senderless monitor alert as inferred", () => {
        const alert = trigger({
            source: "datadog",
            actor: { source: "datadog", id: "", human: false },
            scope: { row: "monitors", observed: true },
        });

        expect(strengthOf(gate(policy, alert, false))).toBe("inferred");
    });

    it("refuses an alert when the accept mode is off", () => {
        const alert = trigger({
            source: "datadog",
            actor: { source: "datadog", id: "", human: false },
            scope: { row: "monitors", observed: true },
        });

        expect(strengthOf(gate({ ...policy, mode: "off" }, alert, false))).toBe(
            "mode_off"
        );
    });

    it("refuses an unlisted bot", () => {
        const bot = { source: "teams", id: "other-bot", human: false };

        expect(
            strengthOf(
                gate(
                    policy,
                    trigger({ actor: bot, addressed: "mention" }),
                    false
                )
            )
        ).toBe("bot_not_listed");
    });
});

const mandate = (patch: Partial<Mandate>): Mandate => ({
    policyVersion: "p1",
    strength: "explicit",
    actor: { source: "teams", id: "alice", human: true },
    basis: { via: "addressed", source: "teams", row: "ops" },
    rules: [],
    scope: "answer a question",
    ...patch,
});

describe("revalidate", () => {
    it("revokes an addressed Mandate when its sender leaves the list", () => {
        const teams = { allowed: [], bots: [], admission: {} };

        expect(
            revalidate({ ...policy, sources: { teams } }, mandate({}), true)
        ).toBe(false);
    });

    it("keeps an inferred Mandate only in auto mode with its rules on", () => {
        const inferred = mandate({
            strength: "inferred",
            actor: { source: "datadog", id: "", human: false },
            basis: {
                via: "admission",
                source: "datadog",
                row: "monitors",
                cell: "unlistedUnaddressed",
            },
            rules: ["alerts"],
        });

        expect(revalidate(policy, inferred, true)).toBe(false);
        expect(revalidate({ ...policy, mode: "auto" }, inferred, true)).toBe(
            true
        );
    });

    it("revokes any Mandate when the Source no longer listens", () => {
        expect(revalidate(policy, mandate({}), false)).toBe(false);
    });
});

describe("toolTier", () => {
    const call = (tool: string, job = "") => ({
        tool,
        args: new Map(job === "" ? [] : [["job", job]]),
    });

    it("runs an allowlisted staging build without a question for an explicit Mandate", () => {
        expect(
            toolTier(policy, call("jenkins_build", "api-staging"), mandate({}))
        ).toBe("auto");
    });

    it("asks first for an allowlisted build under an inferred Mandate", () => {
        const inferred = mandate({ strength: "inferred" });

        expect(
            toolTier(policy, call("jenkins_build", "api-staging"), inferred)
        ).toBe("confirm");
    });

    describe("under an inferred Mandate that rests on a rule", () => {
        const lets = (tools: ReadonlyArray<string>, enabled = true) => ({
            ...policy,
            rules: [{ ...policy.rules[0]!, enabled, tools }],
        });

        const inferred = mandate({ strength: "inferred", rules: ["alerts"] });
        const build = call("jenkins_build", "api-staging");

        it("runs an auto tool without a question when the rule names it", () => {
            expect(toolTier(lets(["jenkins_*"]), build, inferred)).toBe("auto");
        });

        it("asks first for an auto tool the rule does not name", () => {
            expect(toolTier(lets(["jira_*"]), build, inferred)).toBe("confirm");
        });

        it("asks first when the rule that names the tool is off", () => {
            expect(toolTier(lets(["jenkins_*"], false), build, inferred)).toBe(
                "confirm"
            );
        });

        it("asks first when the Mandate rests on another rule", () => {
            const other = mandate({ strength: "inferred", rules: ["builds"] });

            expect(toolTier(lets(["jenkins_*"]), build, other)).toBe("confirm");
        });

        it("does not lift a tool above its tier: confirm stays confirm, deny stays deny", () => {
            const all = lets(["*"]);

            expect(
                toolTier(all, call("jenkins_build", "api-prod"), inferred)
            ).toBe("confirm");

            expect(toolTier(all, call("jira_delete_issue"), inferred)).toBe(
                "deny"
            );

            expect(toolTier(all, call("unknown_tool"), inferred)).toBe("deny");
        });

        it("asks first for a message to people outside the Ticket, also when the rule names it", () => {
            const outreach = {
                ...lets(["outreach:*"]),
                tools: [{ tool: "outreach:devops", tier: "auto" as const }],
            };

            expect(toolTier(outreach, call("outreach:devops"), inferred)).toBe(
                "confirm"
            );
        });
    });

    it("asks first for any other build", () => {
        expect(
            toolTier(policy, call("jenkins_build", "api-prod"), mandate({}))
        ).toBe("confirm");
    });

    it("denies a tool that a rule denies", () => {
        expect(toolTier(policy, call("jira_delete_issue"), mandate({}))).toBe(
            "deny"
        );
    });

    it("names the connected tools that no rule names, for the warning at start", () => {
        expect(
            unruledTools(policy, [
                "jenkins_build",
                "jira_delete_issue",
                "datadog_search_logs",
                "jira_create_issue",
            ])
        ).toEqual(["datadog_search_logs", "jira_create_issue"]);
    });

    it("says in the warning at start which commands show the tools and add a rule", () => {
        expect(unruledToolsText(["datadog_search_logs"])).toBe(
            "no tool rule of the Policy names 1 connected tool, so the agent cannot call it: datadog_search_logs. See each tool with its tier: haumea tools. Add a rule: haumea policy tool <pattern> <tier>"
        );
        expect(unruledToolsText(["a", "b"])).toContain(
            "2 connected tools, so the agent cannot call them: a, b. See each tool with its tier: haumea tools."
        );
    });

    it("has no default: a tool that no rule names does not run, whatever it says about itself", () => {
        expect(toolTier(policy, call("datadog_search_logs"), mandate({}))).toBe(
            "deny"
        );
        expect(toolTier(policy, call("jira_create_issue"), mandate({}))).toBe(
            "deny"
        );
        expect(toolRule(policy, call("jira_create_issue"))).toBeUndefined();
    });

    it("keeps a value with a line break out of a rule that lets a call run, and inside a deny", () => {
        const sneaky = "api-prod\n-staging";

        // `*-staging` would match across the break; the call asks first, as a prod build does.
        expect(
            toolTier(policy, call("jenkins_build", sneaky), mandate({}))
        ).toBe("confirm");

        const denying = {
            ...policy,
            tools: [
                {
                    tool: "shell_run",
                    args: { job: "*rm -rf*" },
                    tier: "deny" as const,
                },
                { tool: "shell_run", tier: "auto" as const },
            ],
        };

        expect(
            toolTier(denying, call("shell_run", "ls\nrm -rf /"), mandate({}))
        ).toBe("deny");
    });

    it("stops the star of a rule that lets a call run at a slash, and not the star of a deny", () => {
        // `*-staging` is a job name, not a job in any folder: a nested name asks first.
        expect(
            toolTier(
                policy,
                call("jenkins_build", "prod/api-staging"),
                mandate({})
            )
        ).toBe("confirm");
        expect(
            toolTier(policy, call("jenkins_build", "api-staging"), mandate({}))
        ).toBe("auto");

        const paths = {
            ...policy,
            tools: [
                {
                    tool: "repo_write",
                    args: { job: "*secrets*" },
                    tier: "deny" as const,
                },
                {
                    tool: "repo_write",
                    args: { job: "docs/*" },
                    tier: "auto" as const,
                },
                {
                    tool: "repo_write",
                    args: { job: "notes/**" },
                    tier: "auto" as const,
                },
                { tool: "repo_write", tier: "confirm" as const },
            ],
        };

        const tier = (path: string) =>
            toolTier(paths, call("repo_write", path), mandate({}));

        expect(tier("docs/readme.md")).toBe("auto");
        // One star is one part of a path; two stars are any depth.
        expect(tier("docs/../src/main.ts")).toBe("confirm");
        expect(tier("docs/a/b.md")).toBe("confirm");
        expect(tier("notes/a/b.md")).toBe("auto");
        // A deny reaches across every slash.
        expect(tier("notes/a/secrets/key")).toBe("deny");
    });

    it("lets a rule name a field inside an object argument", () => {
        const facts = argumentFacts({
            job: "deploy",
            options: { env: "prod", tags: ["a"], deep: { region: "eu" } },
            count: 2,
        });

        expect(Object.fromEntries(facts)).toMatchObject({
            job: "deploy",
            "options.env": "prod",
            "options.tags": '["a"]',
            "options.deep.region": "eu",
            count: "2",
        });

        const rules = {
            ...policy,
            tools: [
                {
                    tool: "jenkins_build",
                    args: { "options.env": "prod" },
                    tier: "deny" as const,
                },
                { tool: "jenkins_build", tier: "auto" as const },
            ],
        };

        expect(
            toolTier(rules, { tool: "jenkins_build", args: facts }, mandate({}))
        ).toBe("deny");
    });
});

describe("globMatches", () => {
    it("treats regular expression characters as text", () => {
        expect(globMatches("a.b*", "a.bc")).toBe(true);
        expect(globMatches("a.b*", "axbc")).toBe(false);
    });
});

describe("rule filters (when)", () => {
    const event = (
        signal: "failing" | "recovered" | undefined,
        meta?: Record<string, string>
    ): Trigger => {
        const base: Trigger = {
            id: "run1",
            source: "github",
            threads: ["github:workflow"],
            actor: { source: "github", id: "", human: false },
            scope: { row: "ci", observed: true },
            text: "[run] CI on main",
            channels: [],
            at: "2026-11-09T00:00:00Z",
        };

        const signalled = signal === undefined ? base : { ...base, signal };

        return meta === undefined ? signalled : { ...signalled, meta };
    };

    const filtering: PolicyConfig = {
        mode: "auto",
        rules: [
            {
                id: "failed-ci",
                name: "CI",
                enabled: true,
                instruction: "Triage.",
                when: { row: "ci", signal: "failing" },
            },
            {
                id: "release-only",
                name: "Release",
                enabled: true,
                instruction: "Release.",
                when: { meta: { branch: "release/*" } },
            },
            { id: "off", name: "Off", enabled: false, instruction: "Off." },
        ],
        sources: {
            github: {
                allowed: [],
                bots: [],
                admission: { ci: { unlistedUnaddressed: "inferred" } },
            },
        },
        tools: [],
    };

    it("refuses an event no rule can match with no model call, and carries the rules that hold", () => {
        // The refusal says, for each enabled rule, the first condition of its `when` that left the event out.
        expect(gate(filtering, event("recovered"), false)).toEqual({
            _tag: "Refused",
            reason: "no_rule_matches",
            detail: "The rule failed-ci is enabled but its `when` does not match this event: `signal` is failing, and this event has the signal recovered. The rule release-only is enabled but its `when` does not match this event: `meta.branch` is release/*, and this event has no branch.",
        });
        expect(gate(filtering, event("failing"), false)).toMatchObject({
            strength: "inferred",
            rules: ["failed-ci"],
        });
        expect(
            gate(filtering, event("failing", { branch: "release/2" }), false)
        ).toMatchObject({ rules: ["failed-ci", "release-only"] });
        // A missing meta key does not match.
        expect(
            gate(filtering, event("failing", { branch: "main" }), false)
        ).toMatchObject({ rules: ["failed-ci"] });
        expect(
            mismatchesText(
                { ...filtering, rules: filtering.rules.slice(1) },
                event("failing", { branch: "main" })
            )
        ).toContain(
            "`meta.branch` is release/*, and this event has branch main."
        );
    });

    it("keeps a rule whose when does not hold out, also beside a rule without a when; never filters a person", () => {
        const open: PolicyConfig = {
            ...filtering,
            rules: [
                ...filtering.rules,
                { id: "any", name: "Any", enabled: true, instruction: "Any." },
            ],
        };

        expect(gate(open, event("recovered"), false)).toMatchObject({
            strength: "inferred",
        });
        // The event matches no `when` of the filtered rules: only the rule without one is left for the model.
        expect(gate(open, event("recovered"), false)).toMatchObject({
            rules: ["any"],
        });
        // No enabled rule at all: the model still sees the event (it may attach it).
        expect(
            gate({ ...filtering, rules: [] }, event("recovered"), false)
        ).toMatchObject({ strength: "inferred" });

        const asked: Trigger = {
            ...event("recovered"),
            actor: { source: "github", id: "alice", human: true },
            addressed: "mention",
        };

        expect(
            gate(
                {
                    ...filtering,
                    sources: {
                        github: {
                            allowed: [{ id: "alice" }],
                            bots: [],
                            admission: {},
                        },
                    },
                },
                asked,
                false
            )
        ).toMatchObject({ strength: "explicit" });
    });
});
