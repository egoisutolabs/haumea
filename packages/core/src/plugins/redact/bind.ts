// Owns the redactor at every crossing from loaded plugin parts into host code: the plugin's texts, its tools
// and commands, and what its Sources say of themselves and fail with.
import { Effect, Layer, Predicate, type Schema } from "effect";
import { redactSchema } from "../../agent/tool-schema-text.ts";
import type { AgentTool, ToolCallRef } from "../../agent/tool.ts";
import {
    type LoadedSource,
    SourceError,
    type SourceKind,
} from "../../sources/kind.ts";
import { redactSender } from "../../sources/registry.ts";
import { PluginFailure, ran, type Work } from "../work.ts";
import type { LoadedPlugin } from "../loaded.ts";
import type { PluginSkill } from "../skills.ts";
import {
    joinRedactors,
    pluginRedactor,
    PluginRedactor,
    redactId,
    type Redactor,
} from "../redact.ts";
import { rememberModelOwner, rememberRedactor } from "./registry.ts";

// The Source boundary for loaded parts: what a Source says of itself and fails with.

// What a Source says about itself is redacted. What it ADMITS is not: an event is the outside world's text, and it
// names logins, ids and Thread keys that also come from `env:` references of the config. A mark in a Thread key
// or in a mention would break routing. A Source must not put its own secret into an event.
// The `route` stays too: it is the path the host listens on. A host message that names it uses `redact`.
const described = (source: LoadedSource, redact: Redactor): LoadedSource => {
    const safe = { ...source, notes: redact(source.notes), redact };

    return source.routes === undefined
        ? safe
        : {
              ...safe,
              routes: source.routes.pipe(
                  Layer.catchTag("SourceError", (error) =>
                      Layer.effectDiscard(
                          Effect.fail(
                              new SourceError({
                                  source: error.source,
                                  message: redact(error.message),
                              })
                          )
                      )
                  )
              ),
          };
};

/** Capture this plugin's redactor before any Source kind enters the registry. */
export const redactSource = (
    kind: SourceKind,
    redact: Redactor
): SourceKind => ({
    ...kind,
    description: redact(kind.description),
    load: (id, settings) =>
        kind.load(id, settings).pipe(
            Effect.provideService(PluginRedactor, redact),
            Effect.mapError(
                (error) =>
                    new SourceError({
                        source: id,
                        message: redact(error.message),
                    })
            ),
            Effect.map((source) => {
                const safe = described(source, redact);

                return source.channel === undefined
                    ? safe
                    : {
                          ...safe,
                          channel: source.channel.pipe(
                              Effect.provideService(PluginRedactor, redact),
                              Effect.map((sender) =>
                                  redactSender(sender, redact)
                              ),
                              Effect.mapError(
                                  (error) =>
                                      new SourceError({
                                          source: id,
                                          message: redact(error.message),
                                      })
                              )
                          ),
                      };
            })
        ),
});

// The whole plugin.

/** A tool's progress lines pass the plugin's redactor before a person can read them. */
const redactProgress = (
    call: ToolCallRef | undefined,
    redact: Redactor
): ToolCallRef | undefined => {
    const progress = call?.progress;

    return call === undefined || progress === undefined
        ? call
        : {
              ...call,
              progress: (text) =>
                  progress(Predicate.isString(text) ? redact(text) : text),
          };
};

/** Every text of a JSON value, keys too, with the plugin's secrets replaced. */
const redactJson = (value: Schema.Json, redact: Redactor): Schema.Json => {
    if (Predicate.isString(value)) return redact(value);

    if (Array.isArray(value))
        return value.map((item: Schema.Json) => redactJson(item, redact));

    if (value === null || typeof value !== "object") return value;

    return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [
            redact(key),
            redactJson(inner, redact),
        ])
    );
};

/** A plugin function's text answer, and its failure, with the plugin's secrets replaced. */
const redactAnswer =
    <Arguments extends ReadonlyArray<unknown>>(
        ask: (...args: Arguments) => Work<string>,
        redact: Redactor
    ) =>
    (...args: Arguments): Work<string> =>
        ran(() => ask(...args)).pipe(
            // The cause is the plugin's text too.
            Effect.mapError(
                (failure) =>
                    new PluginFailure(new Error(redact(String(failure.cause))))
            ),
            Effect.map((answer) =>
                Predicate.isString(answer) ? redact(answer) : answer
            )
        );

/** A skill's text with the plugin's secrets replaced: now for a fixed text, at each read for a function. */
const redactSkillText = (
    text: PluginSkill["text"],
    redact: Redactor
): PluginSkill["text"] =>
    Predicate.isString(text) ? redact(text) : redactAnswer(text, redact);

/**
 * Bind one plugin's redactor to its tools and host diagnostics without changing the Engine. `spoken` is the
 * redactor of what its commands say: a command reads more secrets than the plugin's other parts.
 */
export const redactPlugin = (
    plugin: LoadedPlugin,
    redact: Redactor = pluginRedactor(),
    spoken: Redactor = redact
): LoadedPlugin => {
    const said = joinRedactors([redact, spoken]);

    const bound: LoadedPlugin = {
        ...plugin,
        name: redact(plugin.name),
        skills: (plugin.skills ?? []).map((skill) => ({
            name: redactId(skill.name, redact),
            description: redact(skill.description),
            text: redactSkillText(skill.text, redact),
        })),
        agents: (plugin.agents ?? []).map((agent) => ({
            ...agent,
            name: redactId(agent.name, redact),
            description: redact(agent.description),
            prompt: redact(agent.prompt),
        })),
        commands: plugin.commands.map((command) => ({
            ...command,
            description: redact(command.description),
            run: (words, context) =>
                command.run(words, {
                    ...context,
                    say: (text) => context.say(said(text)),
                }),
        })),
        sources: plugin.sources.map((kind) => redactSource(kind, redact)),
        tools: plugin.tools.map((tool): AgentTool => {
            const run: AgentTool["run"] = (args, call) =>
                tool.run(args, redactProgress(call, redact)).pipe(
                    Effect.provideService(PluginRedactor, redact),
                    Effect.map((output) =>
                        output.data === undefined
                            ? { ...output, text: redact(output.text) }
                            : {
                                  ...output,
                                  text: redact(output.text),
                                  data: redactJson(output.data, redact),
                              }
                    )
                );

            const reconcile = tool.reconcile;

            const safe = {
                ...tool,
                description: redact(tool.description),
                // SAFETY: only string values of the schema change; it stays the JSON Schema it was.
                parameters: redactSchema(
                    tool.parameters,
                    redact
                ) as AgentTool["parameters"],
                run,
            };

            return reconcile === undefined
                ? safe
                : {
                      ...safe,
                      reconcile: (...args) =>
                          reconcile(...args).pipe(
                              Effect.provideService(PluginRedactor, redact)
                          ),
                  };
        }),
    };

    const withOrigin =
        plugin.origin === undefined
            ? bound
            : { ...bound, origin: redact(plugin.origin) };

    const noted =
        plugin.notes === undefined
            ? withOrigin
            : { ...withOrigin, notes: redact(plugin.notes) };

    const safe =
        plugin.noteFunctions === undefined
            ? noted
            : {
                  ...noted,
                  noteFunctions: plugin.noteFunctions.map((ask) =>
                      redactAnswer(ask, redact)
                  ),
              };

    // What the plugin's Effects log passes the same redactor, under the plugin's name.
    for (const host of safe.hosts ?? []) host.bind({ name: safe.name, redact });

    rememberRedactor(safe, redact, said);

    for (const model of safe.models ?? []) rememberModelOwner(model, safe.name);

    return safe;
};
