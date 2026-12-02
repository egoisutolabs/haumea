// Owns a haumea for the tests of the Policy page: it keeps a Policy with its revisions, takes a save against a
// base revision as haumea does, and answers the checks of a draft with what the test says the API would answer.
// The sentences of a change are the API's own (`packages/core/test/admin/policy-review.test.ts` covers them):
// here a test gives them, and the page must show them as they are.
import { vi } from "vitest";
import type { PolicyConfig, PolicyState } from "@/lib/api";
import type {
    PolicyChange,
    PolicyReview,
    RevisionEntry,
    SampleFields,
    Trial,
    Unreadable,
} from "@/lib/api/policy-review";
import { NOW, bareSettings, policyReview } from "./dashboard";

/** One request the page sent, with the body of a POST. */
export interface Sent {
    path: string;
    method: string;
    body: {
        policy?: PolicyConfig;
        base?: number;
        against?: number;
        call?: { tool: string; args: SampleFields };
        event?: SampleFields;
    };
}

export interface FakeOptions {
    policy?: Partial<PolicyConfig>;
    /** The ids of the configured Sources. */
    sources?: string[];
    /** The connected tools. */
    known?: string[];
    /** The changes of a draft against a Policy. Without it: one sentence for the mode, one for the tool rules. */
    changes?: (draft: PolicyConfig, from: PolicyConfig) => PolicyChange[];
    /** Parts of the review that replace the fake's own, such as `problem` or the coverage of the rules. */
    review?: (draft: PolicyConfig) => Partial<PolicyReview> | Unreadable;
    trial?: (body: Sent["body"]) => Trial | Unreadable;
}

const matches = (pattern: string, tool: string): boolean =>
    new RegExp(
        `^${pattern
            .split("*")
            .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
            .join(".*")}$`
    ).test(tool);

const plainChanges = (
    draft: PolicyConfig,
    from: PolicyConfig
): PolicyChange[] => [
    ...(draft.mode === from.mode
        ? []
        : [
              {
                  section: "work" as const,
                  text: `Accept mode ${from.mode} → ${draft.mode}.`,
                  widening: draft.mode === "auto",
              },
          ]),
    ...(JSON.stringify(draft.rules) === JSON.stringify(from.rules)
        ? []
        : [
              {
                  section: "work" as const,
                  text: "The work rules changed.",
                  widening: false,
              },
          ]),
    ...(JSON.stringify(draft.sources) === JSON.stringify(from.sources)
        ? []
        : [
              {
                  section: "people" as const,
                  text: "The people changed.",
                  widening: false,
              },
          ]),
    ...(JSON.stringify(draft.tools) === JSON.stringify(from.tools)
        ? []
        : [
              {
                  section: "tools" as const,
                  text: `The tool rules changed: ${draft.tools.map((rule) => `\`${rule.tool}\` ${rule.tier}`).join(", ")}.`,
                  widening: false,
              },
          ]),
];

/** Stub `fetch` with a haumea that holds one Policy. The object that comes back reads and changes it. */
export const fakePolicy = (options: FakeOptions = {}) => {
    const first: PolicyConfig = {
        mode: "observe",
        rules: [],
        sources: {},
        tools: [],
        ...options.policy,
    };

    const revisions: RevisionEntry[] = [
        {
            revision: 1,
            version: "p-1",
            by: "config file",
            at: NOW - 7_200_000,
            policy: first,
        },
    ];

    const sent: Sent[] = [];
    const known = options.known ?? [];
    const changesOf = options.changes ?? plainChanges;

    const current = (): RevisionEntry => {
        const entry = revisions[0];

        if (entry === undefined) throw new Error("no revision");

        return entry;
    };

    /** Store a Policy as the next revision, as a save of another person does. */
    const apply = (policy: PolicyConfig, by = "operator"): RevisionEntry => {
        const before = current();

        const entry = {
            revision: before.revision + 1,
            version: `p-${before.revision + 1}`,
            by,
            at: NOW,
            policy,
            changes: changesOf(policy, before.policy),
        };

        revisions.unshift(entry);

        return entry;
    };

    const state = (): PolicyState => {
        const { changes: _changes, ...now } = current();

        return { ...now, fileVersion: "p-1", history: [] };
    };

    const review = (body: Sent["body"]): PolicyReview | Unreadable => {
        const draft = body.policy;

        if (draft === undefined) return { invalid: "No Policy was sent." };

        const own = options.review?.(draft) ?? {};

        if ("invalid" in own) return own;

        const from =
            revisions.find((entry) => entry.revision === body.against) ??
            current();

        return policyReview({
            revision: from.revision,
            changes: changesOf(draft, from.policy),
            tools: {
                rules: draft.tools.map((rule, index) => {
                    const hit = known.filter((tool) =>
                        matches(rule.tool, tool)
                    );

                    return {
                        matches: hit,
                        first: hit.filter(
                            (tool) =>
                                !draft.tools
                                    .slice(0, index)
                                    .some((earlier) =>
                                        matches(earlier.tool, tool)
                                    )
                        ),
                        counted: true,
                    };
                }),
                uncovered: known.filter(
                    (tool) =>
                        !draft.tools.some((rule) => matches(rule.tool, tool))
                ),
                known,
            },
            ...own,
        });
    };

    const answer = (path: string, body: Sent["body"]): object | undefined => {
        if (path === "/api/policy/review") return review(body);

        if (path === "/api/policy/try")
            return options.trial?.(body) ?? { invalid: "No sample." };

        if (path === "/api/policy/revisions") return revisions;

        if (path === "/api/settings")
            return {
                ...bareSettings(),
                sources: (options.sources ?? []).map((id) => ({
                    id,
                    kind: "console",
                    enabled: true,
                    receives: true,
                    intake: false,
                    answers: true,
                    notes: [],
                    inPolicy: true,
                })),
            };

        if (path !== "/api/policy") return undefined;

        if (body.policy === undefined) return state();

        // A save: against the newest revision, or refused as haumea refuses it.
        if (body.base !== current().revision)
            return {
                done: false,
                conflict: true,
                why: `Another save came first (revision ${current().revision}).`,
            };

        const saved = apply(body.policy);

        return { done: true, revision: saved.revision };
    };

    vi.stubGlobal(
        "fetch",
        vi.fn(async (path: string, init?: RequestInit) => {
            const body: Sent["body"] =
                typeof init?.body === "string" ? JSON.parse(init.body) : {};

            sent.push({ path, method: init?.method ?? "GET", body });

            const found = answer(path, body);

            return found === undefined
                ? Response.json({ error: "no such path" }, { status: 500 })
                : Response.json(found);
        })
    );

    return {
        sent,
        /** The saves the page sent. */
        saves: () =>
            sent.filter(
                (request) =>
                    request.path === "/api/policy" && request.method === "POST"
            ),
        current,
        apply,
    };
};
