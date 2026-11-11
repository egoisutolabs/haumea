// Tests of the Policy editor's text forms: what a person types must become the rule they meant, or nothing.
import { describe, expect, it } from "vitest";
import type { PolicyConfig } from "@/lib/api";
import { argsOf, argsText, changes, listedOf } from "@/lib/policy";
import { draftOf } from "@/lib/policy-draft";

describe("the argument patterns of a tool rule", () => {
    it("reads name=pattern parts, and an empty text as any arguments", () => {
        expect(argsOf("job=*-staging, branch=main")).toEqual({
            job: "*-staging",
            branch: "main",
        });
        expect(argsOf("  ")).toBeUndefined();
        expect(argsOf("query=a=b")).toEqual({ query: "a=b" });
        expect(argsText({ job: "x", branch: "main" })).toBe(
            "job=x, branch=main"
        );
    });

    it("answers invalid for a text with a mistake, so the rule does not become any arguments", () => {
        expect(argsOf("branch:main")).toBe("invalid");
        expect(argsOf("job=x, branch")).toBe("invalid");
        expect(argsOf("=main")).toBe("invalid");
        expect(argsOf("job=")).toBe("invalid");
    });
});

describe("a listed person", () => {
    it("reads an id with an optional name", () => {
        expect(listedOf("alice")).toMatchObject({ id: "alice" });
        expect(listedOf("  ")).toBeUndefined();
    });
});

describe("what a save changes, as the person reads it before they confirm", () => {
    const before: PolicyConfig = {
        mode: "observe",
        rules: [
            { id: "ci", name: "CI", enabled: true, instruction: "Look." },
            { id: "old", name: "Old", enabled: true, instruction: "Old." },
            { id: "same", name: "Same", enabled: true, instruction: "Same." },
            { id: "text", name: "Text", enabled: true, instruction: "One." },
        ],
        sources: {
            teams: {
                allowed: [{ id: "alice", name: "Alice" }, { id: "bob" }],
                bots: [],
                admission: {},
            },
            gone: { allowed: [], bots: [], admission: {} },
        },
        tools: [{ tool: "datadog_*", tier: "read" }],
    };

    it("names each change: the mode, rules, people, admission and tool rules", () => {
        const after: PolicyConfig = {
            mode: "auto",
            rules: [
                { id: "ci", name: "CI", enabled: false, instruction: "Look." },
                {
                    id: "same",
                    name: "Same",
                    enabled: true,
                    instruction: "Same.",
                },
                {
                    id: "text",
                    name: "Text",
                    enabled: true,
                    instruction: "Two.",
                },
                { id: "new", name: "New", enabled: true, instruction: "New." },
            ],
            sources: {
                teams: {
                    allowed: [{ id: "alice", name: "Alice" }, { id: "carol" }],
                    bots: [{ id: "ci-bot" }],
                    admission: { ops: { unlistedAddressed: "explicit" } },
                },
                github: { allowed: [], bots: [], admission: {} },
            },
            tools: [
                { tool: "datadog_*", tier: "read" },
                { tool: "jira_create_issue", tier: "auto" },
            ],
        };

        expect(changes(before, after)).toEqual([
            "Accept mode: observe to auto",
            "Rule ci: turned off",
            "Rule text: changed",
            "Rule new: added",
            "Rule old: removed",
            "teams, allowed people: added carol",
            "teams, allowed people: removed bob",
            "teams, bots: added ci-bot",
            "teams: the admission table changed",
            "Source gone: removed from the Policy (its messages are ignored)",
            "Source github: added to the Policy",
            "Tool rules: 1 before, 2 now, or their order or tiers changed",
        ]);
    });

    it("says nothing when nothing changed", () => {
        expect(changes(before, before)).toEqual([]);
    });
});

describe("an unsaved draft that the session keeps", () => {
    const policy = { mode: "auto", rules: [], sources: {}, tools: [] };

    it("comes back for the revision it was made from, and for no other", () => {
        const text = JSON.stringify({ base: 4, policy });

        expect(draftOf(text, 4)).toEqual(policy);
        expect(draftOf(text, 5)).toBeUndefined();
        expect(draftOf(null, 4)).toBeUndefined();
    });

    it("is ignored when it is not a draft: broken text, or the shape of an older haumea", () => {
        expect(draftOf("{not json", 4)).toBeUndefined();
        expect(draftOf(JSON.stringify(policy), 4)).toBeUndefined();
        expect(
            draftOf(JSON.stringify({ base: 4, policy: { mode: "auto" } }), 4)
        ).toBeUndefined();
        expect(draftOf(JSON.stringify([4, policy]), 4)).toBeUndefined();
    });
});
