// @vitest-environment jsdom
// Tests of the Policy as the editor changes it: the text forms a person types, what a field must hold before the
// draft can be applied, a draft moved onto a newer revision, and the draft that the session keeps.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PolicyConfig } from "@/lib/api";
import {
    argsOf,
    argsText,
    inPageOrder,
    listedOf,
    listedProblem,
    moved,
    partOf,
    patternProblem,
    problemsOf,
    rebase,
    ruleFor,
    ruleIdProblem,
    sampleOf,
    segmentsOf,
    toolKey,
    whenOf,
    whenText,
} from "@/lib/policy";
import { draftOf, keepDraft, loadDraft } from "@/lib/policy-draft";

const base: PolicyConfig = {
    mode: "observe",
    rules: [{ id: "ci", name: "CI", enabled: false, instruction: "Look." }],
    sources: {
        teams: {
            allowed: [{ id: "u1", name: "Ada" }],
            bots: [],
            admission: {},
        },
    },
    tools: [{ tool: "datadog_*", tier: "read" }],
};

afterEach(() => sessionStorage.clear());

describe("the argument conditions of a tool rule", () => {
    it("reads name=pattern parts, and an empty text as any arguments", () => {
        expect(argsOf("job=*-staging, branch=main")).toEqual({
            job: "*-staging",
            branch: "main",
        });
        expect(argsOf("  ")).toBeUndefined();
        expect(argsOf("query=a=b")).toEqual({ query: "a=b" });
        expect(argsText({ job: "*-staging", branch: "main" })).toBe(
            "job=*-staging, branch=main"
        );
        expect(argsText(undefined)).toBe("");
    });

    it("answers invalid for a text with a mistake, so the rule does not become any arguments", () => {
        expect(argsOf("branch:main")).toBe("invalid");
        expect(argsOf("job=*-staging, branch")).toBe("invalid");
        expect(argsOf("=main")).toBe("invalid");
        expect(argsOf("job=")).toBe("invalid");
    });
});

describe("the other texts a person types", () => {
    it("reads a listed person as an id with an optional name", () => {
        expect(listedOf("u1 | Ada")).toEqual({ id: "u1", name: "Ada" });
        expect(listedOf("u1")).toEqual({ id: "u1" });
        expect(listedOf(" | Ada")).toBeUndefined();
    });

    it("reads the condition of a work rule as a JSON object, and anything else as invalid", () => {
        expect(whenOf("")).toBeUndefined();
        expect(whenOf('{"source":"ci"}')).toEqual({ source: "ci" });
        expect(whenOf("source=ci")).toBe("invalid");
        expect(whenOf('{"source":')).toBe("invalid");
        expect(whenText({ source: "ci" })).toBe('{"source":"ci"}');
        expect(whenText(undefined)).toBe("");
    });

    it("reads the arguments of a sample call as a JSON object, and an empty text as no arguments", () => {
        expect(sampleOf("")).toEqual({});
        expect(sampleOf('{"job": "a"}')).toEqual({ job: "a" });
        expect(sampleOf("[1]")).toBe("invalid");
        expect(sampleOf("null")).toBe("invalid");
        expect(sampleOf("{job}")).toBe("invalid");
    });

    it("splits a sentence of the API into text and the names that are code", () => {
        expect(segmentsOf("`builds_env`: asks → may run.")).toEqual([
            { text: "builds_env", code: true },
            { text: ": asks → may run.", code: false },
        ]);
        expect(segmentsOf("plain")).toEqual([{ text: "plain", code: false }]);
    });

    it("moves an entry of a list to another place, and leaves the list alone for a place outside it", () => {
        expect(moved(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
        expect(moved(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
        expect(moved(["a", "b"], 0, 5)).toEqual(["a", "b"]);
        expect(moved(["a", "b"], 7, 0)).toEqual(["a", "b"]);
    });
});

describe("what a field must hold before the draft can be applied", () => {
    it("wants a tool pattern without spaces", () => {
        expect(patternProblem("builds_*")).toBeUndefined();
        expect(patternProblem(" ")).toMatch(/needs a tool name or a pattern/);
        expect(patternProblem("builds env")).toMatch(/no spaces/);
    });

    it("wants a new rule id of the allowed letters that no rule has", () => {
        expect(ruleIdProblem("failed-build", base.rules)).toBeUndefined();
        expect(ruleIdProblem("Failed Build", base.rules)).toMatch(/lower-case/);
        expect(ruleIdProblem("ci", base.rules)).toBe(
            "A work rule ci exists already."
        );
    });

    it("wants a new person with an id that is not on the list, and a name that is not too long", () => {
        const { allowed } = partOf(base, "teams");

        expect(listedProblem("u2", "Bo", allowed)).toBeUndefined();
        expect(listedProblem("", "Bo", allowed)).toMatch(/Give the id/);
        expect(listedProblem(" u1 ", "", allowed)).toBe(
            "u1 is on this list already."
        );
        expect(listedProblem("x".repeat(201), "", allowed)).toMatch(
            /at most 200/
        );
        expect(listedProblem("u2", "n".repeat(101), allowed)).toMatch(
            /at most 100/
        );
        expect(partOf(base, "other").allowed).toEqual([]);
    });

    it("names every field of the draft that haumea would refuse, in the order of the page", () => {
        const problems = problemsOf({
            ...base,
            rules: [
                { id: "a", name: "", enabled: true, instruction: "" },
                {
                    id: "b",
                    name: "n".repeat(101),
                    enabled: true,
                    instruction: "i".repeat(2001),
                },
            ],
            tools: [
                { tool: "ok_*", tier: "read" },
                { tool: "", tier: "confirm" },
            ],
        });

        expect(problems.map((problem) => problem.message)).toEqual([
            "Work rule a needs a name.",
            "Work rule a needs an instruction: what the agent does for this work.",
            "Work rule b: the name has more than 100 characters.",
            "Work rule b: the instruction has more than 2000 characters.",
            "Tool rule 2: A rule needs a tool name or a pattern, such as builds_*.",
        ]);
        expect(problems.at(-1)?.key).toBe(toolKey(1, "pattern"));
        expect(problemsOf(base)).toEqual([]);

        // A problem that a field tells later still comes at its place of the page.
        expect(
            inPageOrder([
                { key: toolKey(0, "args"), section: "tools", message: "t" },
                { key: "people:x", section: "people", message: "p" },
                { key: "work:a:when", section: "work", message: "w" },
            ]).map((problem) => problem.message)
        ).toEqual(["w", "p", "t"]);
    });

    it("starts a rule for one tool as one that asks a person", () => {
        expect(ruleFor("builds_exit")).toEqual({
            tool: "builds_exit",
            tier: "confirm",
        });
    });
});

describe("a draft moved onto a newer revision", () => {
    const theirs: PolicyConfig = { ...base, mode: "auto" };

    it("keeps the draft's changes and takes every other part from the newer revision", () => {
        const mine: PolicyConfig = {
            ...base,
            tools: [...base.tools, { tool: "jira_*", tier: "confirm" }],
        };

        expect(rebase(base, theirs, mine)).toEqual({
            policy: { ...mine, mode: "auto" },
            both: [],
        });
    });

    it("keeps the draft's version of a part both changed, and names the part", () => {
        const mine: PolicyConfig = {
            ...base,
            mode: "off",
            sources: {
                teams: { allowed: [], bots: [], admission: {} },
            },
        };

        const other: PolicyConfig = {
            ...theirs,
            sources: {
                teams: {
                    allowed: [{ id: "u9" }],
                    bots: [],
                    admission: {},
                },
                ci: { allowed: [], bots: [], admission: {} },
            },
        };

        const merged = rebase(base, other, mine);

        expect(merged.policy.mode).toBe("off");
        expect(merged.policy.sources["teams"]?.allowed).toEqual([]);
        // A Source that only the other save added comes along.
        expect(merged.policy.sources["ci"]).toBeDefined();
        expect(merged.both).toEqual([
            "the people and places of teams",
            "the accept mode",
        ]);
    });

    it("does not call a part a conflict when both made the same change, and drops a Source the draft removed", () => {
        const { teams: _teams, ...none } = base.sources;
        const mine: PolicyConfig = { ...base, mode: "auto", sources: none };
        const merged = rebase(base, theirs, mine);

        expect(merged.both).toEqual([]);
        expect(merged.policy.sources).toEqual({});
    });
});

describe("a draft that the session keeps", () => {
    it("comes back with the revision it was made from, also when a newer one applies now", () => {
        keepDraft({ base: 3, policy: base });

        expect(loadDraft()).toEqual({ base: 3, policy: base });
        expect(draftOf(JSON.stringify({ base: 3, policy: base }))?.base).toBe(
            3
        );
    });

    it("is ignored when it is not a draft: broken text, or the shape of an older haumea", () => {
        expect(draftOf(null)).toBeUndefined();
        expect(draftOf("{not json")).toBeUndefined();
        expect(draftOf("null")).toBeUndefined();
        expect(
            draftOf(JSON.stringify({ base: "3", policy: base }))
        ).toBeUndefined();
        expect(draftOf(JSON.stringify({ base: 3 }))).toBeUndefined();
        expect(
            draftOf(
                JSON.stringify({ base: 3, policy: { ...base, mode: "loud" } })
            )
        ).toBeUndefined();
        expect(
            draftOf(
                JSON.stringify({ base: 3, policy: { mode: "off", rules: [] } })
            )
        ).toBeUndefined();
    });

    it("tells the page when a draft starts to wait and when it is gone, and not when nothing changed", () => {
        const heard = vi.fn();

        window.addEventListener("haumea:policy-draft", heard);
        keepDraft({ base: 1, policy: base });
        keepDraft({ base: 1, policy: base });
        expect(heard).toHaveBeenCalledTimes(1);

        keepDraft(undefined);
        keepDraft(undefined);
        expect(heard).toHaveBeenCalledTimes(2);
        expect(loadDraft()).toBeUndefined();
        window.removeEventListener("haumea:policy-draft", heard);
    });
});
