// `haumea policy import` and `haumea policy export`: the two ways to end a difference between the `policy` of the
// config file and the Policy in force, which is in the state after the first start. `import` makes the file's
// Policy a new revision; `export` writes the Policy in force back to the file.
import { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { Effect, Schema } from "effect";
import { paths, Problem, setupOf, type Context } from "../context.ts";
import { Fields, fitting, writeSetup } from "../setup-file.ts";
import { policyDifference } from "./difference.ts";
import { changePolicy, policyOf, samePolicy } from "./place.ts";

const LEGEND = "(+ added, - removed, ~ changed)";

/** The `policy` of the config file as it is written now. */
const inFile = (context: Context): PolicyConfig => {
    const setup = setupOf(context);

    return fitting(
        paths(context).config,
        setup,
        () =>
            Schema.decodeUnknownSync(PolicyConfig, { errors: "all" })(
                setup["policy"]
            ),
        ["policy"]
    );
};

const BEFORE_START =
    "The Policy is still in the config file: haumea has not started on this home yet, so the file's Policy is the one in force and there is nothing to";

/** Make the file's Policy the Policy in force: show the difference, and save the revision with `--yes`. */
export const importPolicy = async (
    context: Context,
    yes: boolean
): Promise<void> => {
    const { config } = paths(context);
    const found = await Effect.runPromise(policyOf(context));
    const file = inFile(context);

    if (found.revision === undefined)
        return context.say(`${BEFORE_START} import.`);

    if (samePolicy(found.policy, file))
        return context.say(
            `The \`policy\` in ${config} is the Policy in force already (revision ${found.revision}). Nothing to import.`
        );

    const difference = [
        `The \`policy\` in ${config} against the Policy in force (revision ${found.revision}) ${LEGEND}:`,
        ...policyDifference(found.policy, file),
    ].join("\n");

    if (!yes)
        throw new Problem(
            `${difference}\nNothing was changed. To make the file's Policy revision ${found.revision + 1}: haumea policy import --yes`
        );

    const changed = await Effect.runPromise(
        changePolicy(
            context,
            () => file,
            () => `the \`policy\` of ${config} is in force.`
        )
    );

    context.say(`${difference}\n${changed.saved}`);
};

/** Write the Policy in force back to the config file, so the file says what holds. */
export const exportPolicy = async (context: Context): Promise<void> => {
    const { config } = paths(context);
    const found = await Effect.runPromise(policyOf(context));
    const file = inFile(context);

    if (found.revision === undefined)
        return context.say(`${BEFORE_START} export.`);

    if (samePolicy(found.policy, file))
        return context.say(
            `The \`policy\` in ${config} is the Policy in force already (revision ${found.revision}). Nothing to export.`
        );

    writeSetup(config, {
        ...setupOf(context),
        policy: Schema.decodeUnknownSync(Fields)(found.policy),
    });

    context.say(
        [
            `Wrote the Policy in force (revision ${found.revision}) to \`policy\` in ${config}. What that changed in the file ${LEGEND}:`,
            ...policyDifference(file, found.policy),
            "The Policy in force did not change. The file is a copy: change the Policy with the `haumea policy` commands or on the dashboard's Policy page.",
        ].join("\n")
    );
};
