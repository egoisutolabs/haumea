// The Policy of a `haumea ask` session: the Policy in force, as `haumea tools` and `haumea policy` read it (the
// state's newest revision once the home has served, else the config file's), with two changes for this session
// only, which are never written anywhere:
//
// - the person at the terminal is on the allowed list of the `terminal` Source;
// - offline, `--allow <tool>=<tier>` gives a tier to the tools of the `--plugin` files that it names. It is the
//   person at the terminal speaking, for a session with the rule model, so it exists only with `--offline`. It
//   adds a rule only for a tool of a `--plugin` file that no rule of the Policy names: it never changes the tier
//   of a tool that the Policy names, deny included, and never touches a tool of the setup or of a tool server.
import { HaumeaConfig } from "@haumea/core/app/config.ts";
import { configPath } from "@haumea/core/app/home.ts";
import { policyInForce } from "@haumea/core/app/policy-in-force.ts";
import {
    type PolicyConfig,
    ToolTier,
} from "@haumea/core/core/policy/config.ts";
import { globMatches } from "@haumea/core/core/policy/tools.ts";
import { PolicySource } from "@haumea/core/core/ports.ts";
import { Plugins } from "@haumea/core/plugins/load.ts";
import { Context, Effect, Layer, Schema } from "effect";
import { PERSON, SOURCE } from "./terminal.ts";

/** One `--allow` of the command line: a tool name or a glob, and the tier the person gives it. */
export interface Allowance {
    readonly tool: string;
    readonly tier: ToolTier;
}

/** Read `<tool>=<tier>`, or the sentence that says what is wrong with it. */
export const allowance = (
    word: string
): Allowance | { readonly problem: string } => {
    const at = word.lastIndexOf("=");
    const tool = word.slice(0, at);
    const tier = Schema.decodeUnknownOption(ToolTier)(word.slice(at + 1));

    return at <= 0 || tier._tag === "None"
        ? {
              problem: `\`--allow\` takes <tool>=<tier>, such as --allow 'pager_*=read', with a tier of read, auto, confirm or deny. It got "${word}".`,
          }
        : { tool, tier: tier.value };
};

/** What the session says about its Policy at its start, one line for each fact. */
export class SessionPolicy extends Context.Service<
    SessionPolicy,
    { readonly lines: ReadonlyArray<string> }
>()("haumea/dev/SessionPolicy") {}

/** The Policy of the session, and what to tell the person about it. */
export interface Placed {
    readonly policy: PolicyConfig;
    readonly lines: ReadonlyArray<string>;
}

/**
 * The session's Policy from the one in force: the person at the terminal on the allowed list, and a rule for
 * each tool of a `--plugin` file that an allowance names and no rule of the Policy names. Pure: the caller says
 * where the Policy came from and which tools the files have.
 */
export const sessionPolicy = (
    inForce: PolicyConfig,
    from: string,
    allowances: ReadonlyArray<Allowance>,
    /** The tools of the plugin files of `--plugin`, by name. */
    extraTools: ReadonlyArray<string>
): Placed => {
    const part = inForce.sources[SOURCE] ?? {
        allowed: [],
        bots: [],
        admission: {},
    };

    const named = (tool: string) =>
        inForce.tools.some((rule) => globMatches(rule.tool, tool));

    const lines = [`Policy: ${from}.`];
    const added: Array<PolicyConfig["tools"][number]> = [];

    for (const given of allowances) {
        const matched = extraTools.filter((tool) =>
            globMatches(given.tool, tool)
        );

        const free = matched.filter(
            (tool) => !named(tool) && !added.some((rule) => rule.tool === tool)
        );

        const kept = matched.filter(named);

        for (const tool of free) added.push({ tool, tier: given.tier });

        lines.push(
            matched.length === 0
                ? `--allow ${given.tool}=${given.tier} names no tool of a --plugin file, and gives nothing.`
                : [
                      ...(free.length === 0
                          ? []
                          : [
                                `For this run only, as you typed it: ${free.join(", ")} ${free.length === 1 ? "has" : "have"} the tier ${given.tier} (--allow ${given.tool}=${given.tier}). The Policy is not changed.`,
                            ]),
                      ...(kept.length === 0
                          ? []
                          : [
                                `${kept.join(", ")} ${kept.length === 1 ? "keeps its" : "keep their"} rule of the Policy: --allow does not change a rule that is there.`,
                            ]),
                  ].join(" ")
        );
    }

    const unruled = extraTools.filter(
        (tool) => !named(tool) && !added.some((rule) => rule.tool === tool)
    );

    if (unruled.length > 0)
        lines.push(
            `No rule names ${unruled.join(", ")}: ${unruled.length === 1 ? "it does" : "they do"} not run. To try ${unruled.length === 1 ? "it" : "them"} in this run only: haumea ask --offline --plugin <file> --allow <tool>=<tier>.`
        );

    return {
        policy: {
            ...inForce,
            sources: {
                ...inForce.sources,
                [SOURCE]: {
                    ...part,
                    allowed: [
                        ...part.allowed,
                        { id: PERSON.id, name: PERSON.name },
                    ],
                },
            },
            // After the Policy's own rules: the first rule that matches wins, so no allowance passes one of them.
            tools: [...inForce.tools, ...added],
        },
        lines,
    };
};

/**
 * The session's Policy as a layer: the PolicySource the Engine and the tool guard read, and what the session says
 * about it. The state is read without being opened for writing, one time at the start of the session.
 */
export const askPolicy = (
    extraFiles: ReadonlyArray<string>,
    allowances: ReadonlyArray<Allowance>
) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const config = yield* HaumeaConfig;
            const plugins = yield* Plugins;
            const state = config.state?.path;

            const stored =
                state === undefined ? undefined : yield* policyInForce(state);

            const extra = new Set(extraFiles);

            const extraTools = plugins
                .filter(
                    (plugin) =>
                        plugin.origin !== undefined && extra.has(plugin.origin)
                )
                .flatMap((plugin) => plugin.tools.map((tool) => tool.name));

            const placed = sessionPolicy(
                stored?.policy ?? config.policy,
                stored === undefined
                    ? `the config file's, ${configPath(process.env, process.cwd())} (haumea has not served from this home yet)`
                    : `revision ${stored.revision} in the state, the Policy in force`,
                allowances,
                extraTools
            );

            return Layer.mergeAll(
                Layer.succeed(PolicySource, {
                    current: Effect.succeed(placed.policy),
                }),
                Layer.succeed(SessionPolicy, { lines: placed.lines })
            );
        })
    );
