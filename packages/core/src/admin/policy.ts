// The Policy in the operator's dashboard: the revision in force, its history, and a save. A save holds at once for
// the gate, the judge and the tool guard; no running work is stopped, and each open Ticket accepted under another
// version gets a note (dsh `PUT settings/:block` and `policyChanged`).
import { Effect, Layer, Schema } from "effect";
import { HaumeaConfig, policyProblem } from "../app/config.ts";
import { Engine } from "../core/engine.ts";
import { PolicyConfig, policyVersion } from "../core/policy/config.ts";
import { PolicyStore } from "../core/policy/store.ts";
import { Store } from "../core/ports.ts";
import { OPERATOR } from "../sources/console.ts";
import { routesOn } from "./route.ts";

const Save = Schema.Struct({
    policy: PolicyConfig,
    /** The revision the person changed. */
    base: Schema.Number,
});

const refused = (why: string) => ({ done: false, why });

/** The routes, for a dashboard that listens on `port`. */
export const policyRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const config = yield* HaumeaConfig;
            const policies = yield* PolicyStore;
            const store = yield* Store;
            const engine = yield* Engine;
            const route = routesOn(port);

            const shown = Effect.gen(function* () {
                const current = yield* policies.current;

                return {
                    ...current,
                    // The config file's `policy` was only the first revision: say when it is not the one in force.
                    fileVersion: policyVersion(config.policy),
                    history: yield* policies.history,
                };
            });

            const save = ({ policy, base }: typeof Save.Type) =>
                Effect.gen(function* () {
                    const problem = policyProblem(config, policy);

                    if (problem !== undefined) return refused(problem);

                    const before = yield* policies.current;

                    if (before.version === policyVersion(policy))
                        return refused("Nothing changed.");

                    // The revision and the notes to the open Tickets are one transaction.
                    return yield* store
                        .transact(
                            Effect.gen(function* () {
                                const saved = yield* policies.save(
                                    policy,
                                    base,
                                    OPERATOR
                                );

                                yield* engine.policyChanged(
                                    before.version,
                                    saved.version
                                );

                                return { done: true, ...saved };
                            })
                        )
                        .pipe(
                            Effect.catchTag("PolicyConflict", (conflict) =>
                                Effect.succeed({
                                    ...refused(
                                        `Another save came first (revision ${conflict.current}). Load it, then make the change again.`
                                    ),
                                    conflict: true,
                                })
                            )
                        );
                });

            return Layer.mergeAll(
                route("GET", "/api/policy", () => shown),
                route("POST", "/api/policy", (_query, request) =>
                    request.json.pipe(
                        Effect.flatMap(
                            Schema.decodeUnknownEffect(Save, {
                                onExcessProperty: "error",
                            })
                        ),
                        Effect.matchEffect({
                            onFailure: () =>
                                Effect.succeed(
                                    refused(
                                        "This is not a Policy: a field is missing, unknown or has a wrong value."
                                    )
                                ),
                            onSuccess: save,
                        })
                    )
                )
            );
        })
    );
