// Where the Policy is, for a command that reads or changes it: the durable state once haumea has started on it
// (the newest revision holds, and a save takes effect at once), and the config file before that.
import { existsSync } from "node:fs";
import { Effect, Schema } from "effect";
import { policyProblem } from "@haumea/core/app/config.ts";
import { stateFile } from "@haumea/core/app/home.ts";
import { Schedule } from "@haumea/core/core/models/schedule.ts";
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { PolicyStore } from "@haumea/core/core/policy/store.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";
import { paths, Problem, setupOf, type Context } from "./context.ts";
import { Fields, fieldsAt, writeSetup } from "./setup-file.ts";

/** Who a revision saved by a command names. */
export const BY = "operator (haumea command)";

const Text = Schema.Struct({ path: Schema.optionalKey(Schema.String) });

const stored = (setup: Fields, config: string) =>
    stateFile(
        config,
        Schema.decodeUnknownSync(Text)(fieldsAt(setup, "state")).path
    );

/** The parts of the config a Policy is checked against: its Sources and its schedules. */
const checkedAgainst = (setup: Fields) => ({
    sources: Object.fromEntries(
        Object.keys(fieldsAt(setup, "sources")).map((id) => [id, { kind: "" }])
    ),
    schedules: Schema.decodeUnknownSync(Schema.Array(Schedule))(
        setup["schedules"] ?? []
    ),
});

/** The Policy in force and where it is. */
export const policyOf = (context: Context) =>
    Effect.gen(function* () {
        const setup = setupOf(context);
        const { config } = paths(context);
        const state = stored(setup, config);
        const inFile = Schema.decodeUnknownSync(PolicyConfig)(setup["policy"]);

        if (!existsSync(state))
            return { policy: inFile, where: config, revision: undefined };

        const history = yield* Effect.flatMap(
            PolicyStore,
            (policies) => policies.history
        ).pipe(Effect.provide(sqliteAt(state)));

        const newest = history[0];

        return newest === undefined
            ? { policy: inFile, where: config, revision: undefined }
            : {
                  policy: newest.policy,
                  where: state,
                  revision: newest.revision,
              };
    });

/** Change the Policy where it is. A Policy that does not fit the config is a Problem, and nothing is stored. */
export const changePolicy = (
    context: Context,
    change: (policy: PolicyConfig) => PolicyConfig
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

            return `Changed the Policy in ${config}.`;
        }

        const saved = yield* Effect.flatMap(PolicyStore, (policies) =>
            policies.save(policy, found.revision, BY)
        ).pipe(Effect.provide(sqliteAt(found.where)));

        return `Saved the Policy as revision ${saved.revision}. It holds at once, also for a haumea that runs now.`;
    });
