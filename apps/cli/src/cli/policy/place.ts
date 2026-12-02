// Where the Policy of a setup is, and how a command changes it there: in the config file before the first start,
// and after it as a new revision in the durable state, which holds at once. Also what a command says when the
// file's `policy` was edited after the first start, and so is not the Policy in force.
import { existsSync } from "node:fs";
import { policyProblem } from "@haumea/core/app/config.ts";
import { stateFile } from "@haumea/core/app/home.ts";
import { Schedule } from "@haumea/core/core/models/schedule.ts";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { PolicyStore } from "@haumea/core/core/policy/store.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";
import { Effect, Schema } from "effect";
import { paths, Problem, setupOf, type Context } from "../context.ts";
import { Fields, fieldsAt, fitting, writeSetup } from "../setup-file.ts";

/** Who a revision saved by a command names. */
const BY = "operator (haumea command)";

const Text = Schema.Struct({ path: Schema.optionalKey(Schema.String) });

const stored = (setup: Fields, config: string) =>
    stateFile(
        config,
        Schema.decodeUnknownSync(Text)(fieldsAt(setup, "state")).path
    );

/** The parts of the config a Policy is checked against: its Sources and its schedules. */
export const checkedAgainst = (setup: Fields) => ({
    sources: Object.fromEntries(
        Object.keys(fieldsAt(setup, "sources")).map((id) => [id, { kind: "" }])
    ),
    schedules: Schema.decodeUnknownSync(Schema.Array(Schedule))(
        setup["schedules"] ?? []
    ),
});

/** A JSON value as text with its keys in order, so that two equal values are the same text. */
const ordered = (value: Schema.Json): string =>
    JSON.stringify(value, (_key, inner: Schema.Json) =>
        Schema.is(Fields)(inner)
            ? Object.fromEntries(
                  Object.entries(inner).toSorted(([left], [right]) =>
                      left.localeCompare(right)
                  )
              )
            : inner
    );

/** Whether two Policies are the same, whatever the order of their keys. */
export const samePolicy = (left: PolicyConfig, right: PolicyConfig): boolean =>
    ordered(Schema.decodeUnknownSync(Schema.Json)(left)) ===
    ordered(Schema.decodeUnknownSync(Schema.Json)(right));

/**
 * The Policy in force and where it is. `edited` says that the config file's `policy` is none of the stored
 * revisions: a person changed the file after the first start, and that change is not in force.
 */
export const policyOf = (context: Context) =>
    Effect.gen(function* () {
        const setup = setupOf(context);
        const { config } = paths(context);
        const state = stored(setup, config);

        const inFile = fitting(
            config,
            setup,
            () =>
                Schema.decodeUnknownSync(PolicyConfig, { errors: "all" })(
                    setup["policy"]
                ),
            ["policy"]
        );

        const file = {
            policy: inFile,
            where: config,
            revision: undefined,
            edited: false,
        };

        if (!existsSync(state)) return file;

        const history = yield* Effect.flatMap(
            PolicyStore,
            (policies) => policies.history
        ).pipe(Effect.provide(sqliteAt(state)));

        const newest = history[0];

        return newest === undefined
            ? file
            : {
                  policy: newest.policy,
                  where: state,
                  revision: newest.revision,
                  edited: !history.some((entry) =>
                      samePolicy(entry.policy, inFile)
                  ),
              };
    });

/**
 * What to tell a person whose edit of the config file's `policy` is not in force: the two commands that end the
 * difference, each way, and where the Policy is changed from here on.
 */
export const editedText = (config: string, revision: number): string =>
    `The \`policy\` in ${config} is not in force: haumea read it at its first start only, and the Policy is now revision ${revision} in the state. To put the file's Policy in force: \`haumea policy import\` (it shows the difference, and saves a new revision with \`--yes\`). To keep the Policy in force and write it back to the file: \`haumea policy export\`. Either one ends this warning. From here on, change the Policy with \`haumea policy allow|disallow|bot|unbot|tool|mode|rule\`, or on the dashboard's Policy page.`;

/** Save a checked Policy revision in the durable store and describe when it holds. */
export const savePolicyRevision = (
    where: string,
    revision: number,
    policy: PolicyConfig,
    /** What the change is, as one sentence, when the caller knows it. */
    what?: string
) =>
    Effect.gen(function* () {
        const saved = yield* Effect.flatMap(PolicyStore, (policies) =>
            policies.save(policy, revision, BY)
        ).pipe(Effect.provide(sqliteAt(where)));

        return `Saved the Policy as revision ${saved.revision}${what === undefined ? "." : `: ${what}`} It holds at once, also for a haumea that runs now.`;
    });

/**
 * Change the Policy where it is, and say what changed. A Policy that does not fit the config is a Problem, and
 * nothing is stored.
 */
export const changePolicy = (
    context: Context,
    change: (policy: PolicyConfig) => PolicyConfig,
    what: (before: PolicyConfig, after: PolicyConfig) => string
) =>
    Effect.gen(function* () {
        const setup = setupOf(context);
        const { config } = paths(context);
        const found = yield* policyOf(context);
        const policy = change(found.policy);
        const problem = policyProblem(checkedAgainst(setup), policy);

        if (problem !== undefined) throw new Problem(problem);

        if (found.revision === undefined) {
            // A Policy is plain JSON data: the file gets it as it is.
            writeSetup(config, {
                ...setup,
                policy: Schema.decodeUnknownSync(Fields)(policy),
            });

            return {
                policy,
                saved: `Changed the Policy in ${config}: ${what(found.policy, policy)}`,
            };
        }

        return {
            policy,
            saved: yield* savePolicyRevision(
                found.where,
                found.revision,
                policy,
                what(found.policy, policy)
            ),
        };
    });
