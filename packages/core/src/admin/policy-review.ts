// The checks of the Policy page before a save, and the saved revisions with what each one changed. A person sees
// what a draft would change against the Policy in force, what its tool rules cover among the connected tools, and
// what the draft and the Policy in force each decide for a sample tool call or event. Every route only reads: no
// tool runs, no model is asked, nothing is stored (the save is `policy.ts`).
import { Effect, Layer, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";
import { HaumeaConfig, policyProblem } from "../app/config.ts";
import { PolicyConfig } from "../core/policy/config.ts";
import { PolicyStore, type StoredPolicy } from "../core/policy/store.ts";
import { StoredScripts } from "../executor/stored-scripts.ts";
import { Toolbox } from "../tools/mcp.ts";
import { NOT_AFFECTED, policyChanges } from "./policy-review/changes.ts";
import { toolCoverage } from "./policy-review/coverage.ts";
import { TERMS } from "./policy-review/terms.ts";
import {
    SampleCall,
    SampleEvent,
    tryCall,
    tryEvent,
} from "./policy-review/trial.ts";
import { routesOn } from "./route.ts";

const Review = Schema.Struct({
    policy: PolicyConfig,
    /** The revision to compare with, when it is not the one in force: the base of a draft that fell behind. */
    against: Schema.optionalKey(Schema.Number),
});

const Trial = Schema.Struct({
    policy: PolicyConfig,
    call: Schema.optionalKey(SampleCall),
    event: Schema.optionalKey(SampleEvent),
});

/** What a body that is no Policy answers: the page keeps its last review and shows this. */
export const NOT_A_POLICY =
    "haumea cannot read this as a Policy: a field is missing or has a value it does not take. Check the fields marked on the page.";

/**
 * The review of `draft` against a stored revision: each change as a sentence, what a save leaves alone, what the
 * draft's tool rules cover among the tools named `known`, and why haumea would refuse to store the draft, if it would.
 */
export const reviewOf = (
    from: StoredPolicy,
    draft: PolicyConfig,
    known: ReadonlyArray<string>,
    problem: string | undefined
) => ({
    revision: from.revision,
    changes: policyChanges(from.policy, draft),
    unaffected: NOT_AFFECTED,
    tools: toolCoverage(draft, known),
    terms: TERMS,
    // Absent from the answer when there is none.
    problem,
});

/**
 * The saved revisions, newest first, each with what its save changed against the one before it. The first
 * revision changed nothing: it came from the config file. The oldest one listed has no `changes` when the
 * revision before it is no longer among those the store answers.
 */
export const revisionsOf = (history: ReadonlyArray<StoredPolicy>) =>
    history.map((entry, index) => {
        const older = history[index + 1];

        return {
            ...entry,
            // Absent from the answer for the oldest one listed.
            changes:
                older === undefined
                    ? undefined
                    : policyChanges(older.policy, entry.policy),
        };
    });

/** The routes, for a dashboard that listens on `port`. */
export const policyReviewRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const config = yield* HaumeaConfig;
            const policies = yield* PolicyStore;
            const toolbox = yield* Toolbox;
            const scripts = (yield* StoredScripts).all;
            const route = routesOn(port);

            // Read at each request: a tool server that connects late adds its tools then.
            const known = () => [
                ...toolbox.tools.map((tool) => tool.name),
                ...scripts.map((script) => `script:${script.name}`),
            ];

            const decoded = <A>(
                schema: Schema.Codec<A>,
                request: HttpServerRequest.HttpServerRequest
            ) =>
                request.json.pipe(
                    Effect.flatMap(
                        Schema.decodeUnknownEffect(schema, {
                            onExcessProperty: "error",
                        })
                    ),
                    Effect.option
                );

            return Layer.mergeAll(
                route("POST", "/api/policy/review", (_query, request) =>
                    Effect.gen(function* () {
                        const body = yield* decoded(Review, request);

                        if (body._tag === "None")
                            return { invalid: NOT_A_POLICY };

                        const { policy, against } = body.value;
                        const current = yield* policies.current;

                        const from =
                            against === undefined
                                ? current
                                : ((yield* policies.history).find(
                                      (entry) => entry.revision === against
                                  ) ?? current);

                        return reviewOf(
                            from,
                            policy,
                            known(),
                            policyProblem(config, policy)
                        );
                    })
                ),
                route("POST", "/api/policy/try", (_query, request) =>
                    Effect.gen(function* () {
                        const body = yield* decoded(Trial, request);

                        if (body._tag === "None")
                            return {
                                invalid:
                                    "haumea cannot read this sample. A tool call needs a tool and arguments as a JSON object; an event needs a Source.",
                            };

                        const { policy, call, event } = body.value;
                        const applied = (yield* policies.current).policy;

                        const decide = (of: PolicyConfig) =>
                            call !== undefined
                                ? tryCall(of, call)
                                : event !== undefined
                                  ? tryEvent(of, event)
                                  : undefined;

                        const draft = decide(policy);
                        const now = decide(applied);

                        return draft === undefined || now === undefined
                            ? {
                                  invalid:
                                      "Give a tool call or an event to try.",
                              }
                            : {
                                  draft,
                                  applied: now,
                                  same:
                                      draft.answer === now.answer &&
                                      draft.said === now.said,
                              };
                    })
                ),
                route("GET", "/api/policy/revisions", () =>
                    Effect.map(policies.history, revisionsOf)
                )
            );
        })
    );
