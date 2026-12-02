// Read what a plugin shows on the dashboard, a panel or its status rows, with the dashboard's own checks. The
// dashboard hides why a panel failed; a test and `haumea plugin check` say it.
import { Cause, Effect, Schema } from "effect";
import { panelBlocks, pluginCause } from "../../admin/panel.ts";
import { statusText } from "../../admin/plugins.ts";
import type { PluginStatusRow } from "../contribution.ts";
import type { LoadedPlugin } from "../loaded.ts";
import { type PanelBlock, panelFault } from "../panel.ts";
import { redactorOf } from "../redact/registry.ts";
import { ran } from "../work.ts";

/**
 * A panel or a status that the dashboard would show as failed. `invalid` is true when the plugin answered, and
 * the answer is not what the dashboard takes: that is a fault of the plugin's code. It is false when the function
 * threw, rejected or did not answer in time, which can be a service that is not there in a test.
 */
export class DisplayFault extends Error {
    readonly invalid: boolean;

    constructor(message: string, invalid: boolean) {
        super(message);
        this.name = "DisplayFault";
        this.invalid = invalid;
    }
}

const STATUS_FORM =
    'status must answer a list of rows such as [{ label: "Queue", value: "3" }], with both as texts';

/** A display read to its value, or to a `DisplayFault` that says in plain words why the dashboard fails. */
const shown = <A, E>(
    plugin: LoadedPlugin,
    what: string,
    read: Effect.Effect<A, E>,
    form: string
): Effect.Effect<A, DisplayFault> =>
    read.pipe(
        Effect.catchCause((cause) => {
            // A stop of the caller is a stop, and no fault of the panel.
            if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;

            const found = Cause.squash(cause);
            const redact = redactorOf(plugin);

            return Effect.fail(
                Schema.isSchemaError(found)
                    ? new DisplayFault(
                          `${what} of the plugin ${plugin.name} is not valid: ${form}`,
                          true
                      )
                    : new DisplayFault(
                          `${what} of the plugin ${plugin.name} could not render: ${redact(pluginCause(cause))}`,
                          false
                      )
            );
        })
    );

/**
 * Render one panel as the dashboard gets it: the blocks checked, redacted for the plugin's secrets and cut to the
 * dashboard's lengths. A `frame` block holds in `html` the whole document its frame loads, with the host's
 * policy in front. An invalid document rejects with a `DisplayFault` that names the block, such as
 * `block [0] has the kind "chart", which does not exist`. `seconds` is the deadline; the dashboard's is five.
 * An Effect in the caller's fiber: a `render` written with Effect runs on the caller's Clock, with the Layer the
 * test opened for the plugin.
 */
export const panelRendered = (
    plugin: LoadedPlugin,
    id: string,
    seconds = 5
): Effect.Effect<ReadonlyArray<PanelBlock>, Error> =>
    Effect.gen(function* () {
        const panel = (plugin.panels ?? []).find((entry) => entry.id === id);

        if (panel === undefined)
            return yield* Effect.fail(
                new Error(
                    `Plugin ${plugin.name} has no panel ${id}. Its panels: ${(plugin.panels ?? []).map((entry) => entry.id).join(", ") || "none"}.`
                )
            );

        const what = `The panel "${id}"`;

        // One render: its value is checked for a plain message first, and then takes the dashboard's own path.
        const answered = yield* shown(
            plugin,
            what,
            ran(panel.render, seconds),
            ""
        );

        // A block can be an object with a field that throws when it is read: that is a fault of the document too.
        const fault = (() => {
            try {
                return panelFault(answered);
            } catch (error) {
                return `reading the document threw ${String(error)}`;
            }
        })();

        if (fault !== undefined)
            return yield* Effect.fail(
                new DisplayFault(
                    `${what} of the plugin ${plugin.name} is not valid: ${redactorOf(plugin)(fault)}.`,
                    true
                )
            );

        return yield* shown(
            plugin,
            what,
            // `panelBlocks` decodes the value again with the dashboard's schema, then redacts and cuts it.
            panelBlocks(plugin, {
                ...panel,
                render: () => Effect.succeed(answered),
            }),
            "the dashboard cannot read it"
        );
    });

/**
 * Read the status rows as the dashboard shows them: at most twelve rows, redacted and cut. Rows that are not
 * `{ label, value }` texts fail with a `DisplayFault`. A plugin with no `status` answers no rows. An Effect in the
 * caller's fiber, as `panelRendered` is.
 */
export const statusRead = (
    plugin: LoadedPlugin,
    seconds = 5
): Effect.Effect<ReadonlyArray<PluginStatusRow>, DisplayFault> =>
    shown(plugin, "The status", statusText(plugin, seconds), STATUS_FORM);

/** One display part that the dashboard would show as failed, and why. */
export interface DisplayProblem {
    /** The part: `panel queue`, or `status`. */
    readonly part: string;
    /** True when the answer itself is wrong; false when the function failed or was late. */
    readonly invalid: boolean;
    readonly why: string;
}

/**
 * Render each panel and the status of a plugin once, with a short deadline, and answer what the dashboard would
 * show as failed. `haumea plugin check` prints these: an invalid answer is a failure, a render that failed is a
 * note, because a panel may need a service that only the serving process has.
 */
export const displayProblems = (
    plugin: LoadedPlugin,
    seconds = 2
): Effect.Effect<ReadonlyArray<DisplayProblem>> => {
    const reads: ReadonlyArray<
        readonly [string, Effect.Effect<object, Error>]
    > = [
        ...(plugin.panels ?? []).map(
            (panel) =>
                [
                    `panel ${redactorOf(plugin)(panel.id)}`,
                    panelRendered(plugin, panel.id, seconds),
                ] as const
        ),
        ...((plugin.statuses ?? []).length === 0
            ? []
            : [["status", statusRead(plugin, seconds)] as const]),
    ];

    return Effect.forEach(reads, ([part, read]) =>
        read.pipe(
            Effect.as<ReadonlyArray<DisplayProblem>>([]),
            Effect.catch((error) =>
                Effect.succeed([
                    {
                        part,
                        invalid: error instanceof DisplayFault && error.invalid,
                        why: error.message,
                    },
                ])
            )
        )
    ).pipe(Effect.map((found) => found.flat()));
};

/**
 * What `haumea plugin check` says about the panels and the status of loaded plugins. `failures` are answers the
 * dashboard cannot show, each with the place of the fault. `notes` are renders that failed or were late: they
 * may only need the serving process, so they do not fail the check.
 */
export const displayReport = (
    plugins: ReadonlyArray<LoadedPlugin>,
    seconds = 2
) =>
    Effect.forEach(plugins, (plugin) => displayProblems(plugin, seconds), {
        concurrency: "unbounded",
    }).pipe(
        Effect.map((found) => {
            const problems = found.flat();

            return {
                failures: problems.flatMap((problem) =>
                    problem.invalid ? [problem.why] : []
                ),
                notes: problems.flatMap((problem) =>
                    problem.invalid ? [] : [`note: ${problem.why}`]
                ),
            };
        })
    );
