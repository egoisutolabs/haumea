// Owns the read of the Policy in force from a home's state file without opening the state for writing, for a
// process that does not serve: `haumea ask --offline` reads the newest revision there, as `haumea tools` and
// `haumea policy` do, while a serving haumea may hold the same file. The file is opened read-only and no
// migration runs, so the read writes nothing, and a revision is never saved here.
import { existsSync } from "node:fs";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Cause, Effect, Layer } from "effect";
import { PolicyStore, type StoredPolicy } from "../core/policy/store.ts";
import { SqlitePolicyStore } from "../store/sqlite/policy.ts";

/** The Policy in force could not be read from a state file that is there. */
export class PolicyUnreadable extends Error {
    override readonly name = "PolicyUnreadable";
}

/**
 * The newest Policy revision of the state file, or nothing when the home has not served yet: no state file, or a
 * state without a revision. A state that is there and cannot be read is a failure with a sentence, and never a
 * silent fall back to the config file's Policy, which is then not the one in force.
 */
export const policyInForce = (
    state: string
): Effect.Effect<StoredPolicy | undefined, PolicyUnreadable> =>
    existsSync(state)
        ? Effect.flatMap(PolicyStore, (policies) => policies.history).pipe(
              Effect.map((history) => history[0]),
              Effect.provide(
                  SqlitePolicyStore.pipe(
                      Layer.provide(
                          SqliteClient.layer({
                              filename: state,
                              readonly: true,
                          })
                      )
                  )
              ),
              Effect.catchCause((cause) =>
                  Effect.fail(
                      new PolicyUnreadable(
                          `The Policy in force could not be read from the state ${state}: ${String(Cause.squash(cause))}`
                      )
                  )
              )
          )
        : Effect.succeed(undefined);
