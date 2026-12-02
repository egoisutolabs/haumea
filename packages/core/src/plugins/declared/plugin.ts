// Owns `haumea.plugin` and `haumea.configure`: the parts of a plugin as its author writes them. The type checks
// that every part needs only what the plugin's Layer and haumea give, and names the part and the service when one
// does not; the value is the plugin's parts bound to the host its Effects run in. Data stays data (a text of
// notes, a description); every function returns an Effect.
import { Context, Effect, type Layer, Predicate } from "effect";
import type { AgentTool, TicketFacts } from "../../agent/tool.ts";
import type { SourceKind } from "../../sources/kind.ts";
import type { PluginAgent } from "../agent.ts";
import type { PluginCommand } from "../command.ts";
import {
    type Contribution,
    definePlugin,
    isBound,
    type BoundParts,
    type PluginStatusRow,
} from "../contribution.ts";
import { PluginFaults } from "../fault.ts";
import type { PluginHooks } from "../hooks.ts";
import type { EndpointModel, PluginModel } from "../models.ts";
import type { PanelDocument, PluginPanel } from "../panel.ts";
import { configured, type ConfiguredPlugin } from "../settings.ts";
import { isHostKind } from "../simple-source.ts";
import type { PluginSkill } from "../skills.ts";
import { asked, hostWork, type Work } from "../work.ts";
import { type Erased, type PluginHost, pluginHost } from "./host.ts";
import { bindTo, type DeclaredPart, isDeclared } from "./made.ts";
import type {
    DeclaredCommand,
    DeclaredHooks,
    DeclaredModel,
    DeclaredSource,
} from "./parts.ts";
import { plain, written } from "./plain.ts";
import { functionFault, type NeedsOf } from "./returns.ts";
import {
    type BaseServices,
    type CommandServices,
    CurrentTicket,
    type LayerServices,
    type SettingsClass,
    type TicketServices,
    type ToolServices,
} from "./services.ts";
import { confinedKind, unconfinedOf } from "./source.ts";
import type { DeclaredTool } from "./tool.ts";

/**
 * The parts of a plugin. Each one is optional. What each part requires is read from the type of the parts as
 * given, and checked against what the Layer and haumea provide (`AllProvided`).
 */
export interface PluginParts {
    /** The plugin's name in messages, logs and spans. The default is its file or package. */
    readonly name?: string;
    /** The contract this plugin expects. Omit it to use the host's current version. */
    readonly api?: number;
    /**
     * The plugin's own services. The host builds the Layer once when serving starts, in the plugin's scope, and
     * closes that scope at shutdown: finalizers run, last one first. A Layer that fails stops the start. It may
     * require `PluginData`, `HttpClient` and the plugin's settings.
     */
    readonly layer?: Layer.Layer<never, Erased, Erased>;
    /** Work for the start of serving, in the plugin's scope: what it acquires is released at shutdown. */
    readonly start?: Effect.Effect<unknown, unknown, Erased>;
    /** Tools for the agents (`haumea.tool`). The Policy's tool rules decide each call. */
    readonly tools?: ReadonlyArray<DeclaredTool<Erased>>;
    readonly hooks?: DeclaredHooks<Erased, Erased>;
    readonly commands?: ReadonlyArray<DeclaredCommand<Erased>>;
    /**
     * Facts for the worker prompt. No permission; at most 2000 characters per plugin. A function is called with
     * the Ticket's facts each time the Ticket's prompt is built, and returns an Effect of the text.
     */
    readonly notes?:
        | string
        | ((ticket: TicketFacts) => Effect.Effect<string, unknown, Erased>);
    /** Named guidance read on demand. It grants no permission. A function returns an Effect of the text. */
    readonly skills?: ReadonlyArray<
        Omit<PluginSkill, "text"> & {
            readonly text:
                | string
                | (() => Effect.Effect<string, unknown, Erased>);
        }
    >;
    /** Display-only rows in the dashboard. The host waits at most five seconds. */
    readonly status?: () => Effect.Effect<
        ReadonlyArray<PluginStatusRow>,
        unknown,
        Erased
    >;
    /** Display-only dashboard panels; pinned panels also appear on Overview. */
    readonly panels?: ReadonlyArray<
        Omit<PluginPanel, "render"> & {
            readonly render: () => Effect.Effect<
                PanelDocument,
                unknown,
                Erased
            >;
        }
    >;
    /** Named OpenAI-compatible endpoints, as data, and custom models (`haumea.model`). */
    readonly models?: ReadonlyArray<EndpointModel | DeclaredModel<Erased>>;
    /** Source kinds: of the simple form (`haumea.source`) or of the full contract (`haumea.defineSource`). */
    readonly sources?: ReadonlyArray<SourceKind | DeclaredSource<Erased>>;
    readonly agents?: ReadonlyArray<PluginAgent>;
}

// What the parts require, read from their types, and who lacks what.

/** What the function of a field answers. */
type Answered<F> = F extends (...args: ReadonlyArray<never>) => infer A
    ? A
    : never;

/** What the entries of a list are. */
type Entry<List> = List extends ReadonlyArray<infer Item> ? Item : never;

/** What the plugin's Layer gives. */
type Given<P> = P extends {
    readonly layer: Layer.Layer<infer Provided, infer _E, infer _R>;
}
    ? Provided
    : never;

/** The plugin's settings service, or nothing. */
type ConfigOf<P> = P extends {
    readonly settings: SettingsClass<infer Self, infer _Name, infer _S>;
}
    ? Self
    : never;

/** One part with the services it lacks, or nothing for a part that has all it requires. */
type Lack<Part extends string, Needs, Provided> = [
    Exclude<Needs, Provided>,
] extends [never]
    ? never
    : { readonly [K in Part]: Exclude<Needs, Provided> };

type Own<P> = Given<P> | ConfigOf<P>;

type FieldLack<P, Field extends string, Provided> = P extends {
    readonly [K in Field]: infer F;
}
    ? Lack<`\`${Field}\``, NeedsOf<Answered<F>>, Provided>
    : never;

type ListLack<
    P,
    Field extends string,
    Inner extends string,
    Id extends string,
> = P extends { readonly [K in Field]: infer List }
    ? Entry<List> extends infer Item
        ? Item extends { readonly [K in Inner]: infer F } & {
              readonly [K in Id]: infer Name extends string;
          }
            ? Lack<
                  `\`${Inner}\` of ${Name} in \`${Field}\``,
                  NeedsOf<Answered<F>>,
                  Own<P> | BaseServices
              >
            : never
        : never
    : never;

type PartLack<P, Field extends string, What extends string> = P extends {
    readonly [K in Field]: infer List;
}
    ? Entry<List> extends infer Part
        ? Part extends DeclaredPart<string, Erased, infer R, infer Name>
            ? Lack<`the ${What} ${Name}`, R, Own<P> | BaseServices>
            : never
        : never
    : never;

/**
 * Every part of `P` that requires a service that nobody provides, with those services: not the plugin's Layer,
 * not its settings, and not haumea for that kind of part. For a plugin that is right, this is `never`.
 */
export type Unprovided<P> =
    | (P extends { readonly tools: infer Tools }
          ? Entry<Tools> extends infer Tool
              ? Tool extends DeclaredTool<infer R, infer Name>
                  ? Lack<`the tool ${Name}`, R, Own<P> | ToolServices>
                  : never
              : never
          : never)
    | (P extends {
          readonly hooks: DeclaredHooks<infer RCall, infer RActivity>;
      }
          ?
                | Lack<
                      "the hooks toolCall and toolResult",
                      RCall,
                      Own<P> | TicketServices
                  >
                | Lack<"the hook activity", RActivity, Own<P> | BaseServices>
          : never)
    | (P extends { readonly commands: infer Commands }
          ? Entry<Commands> extends infer Command
              ? Command extends DeclaredCommand<infer R, infer Name, infer Lazy>
                  ? Lack<
                        `the command ${Name}`,
                        R,
                        // A command that said `layer: false` gets nothing of the Layer.
                        | ([Lazy] extends [false] ? never : Given<P>)
                        | ConfigOf<P>
                        | CommandServices
                    >
                  : never
              : never
          : never)
    | FieldLack<P, "notes", Own<P> | TicketServices>
    | FieldLack<P, "status", Own<P> | BaseServices>
    | ListLack<P, "skills", "text", "name">
    | ListLack<P, "panels", "render", "id">
    | PartLack<P, "models", "model">
    | PartLack<P, "sources", "Source kind">
    | (P extends { readonly start: infer Start }
          ? Lack<"`start`", NeedsOf<Start>, Own<P> | BaseServices>
          : never)
    | (P extends {
          readonly layer: Layer.Layer<infer _Provided, infer _E, infer R>;
      }
          ? Lack<"the Layer", R, ConfigOf<P> | LayerServices>
          : never);

type Together<Union> = (
    Union extends Union ? (_: Union) => void : never
) extends (_: infer All) => void
    ? { readonly [K in keyof All]: All[K] }
    : never;

/**
 * Nothing more for a plugin whose parts have all they require. For one that lacks a service, a field that cannot
 * be given: the compiler then names the sentence below, and under it each part with the services it lacks.
 */
export type AllProvided<P> = [Unprovided<P>] extends [never]
    ? unknown
    : {
          readonly "A part of this plugin requires a service that neither its Layer nor haumea provides. Missing, by part": Together<
              Unprovided<P>
          >;
      };

// The parts bound to one host.

/** The bound parts while they are built: each one is added only when the author gave it. */
type Draft<T> = { -readonly [K in keyof T]: T[K] };

/** A function of the plugin itself as the host calls it: its Effect runs in the plugin's host. */
const lifted =
    <Args extends ReadonlyArray<unknown>, A>(
        host: PluginHost,
        part: string,
        place: string,
        ask: (...args: Args) => Effect.Effect<A, unknown, Erased>,
        own: (...args: Args) => Context.Context<never> = () => Context.empty()
    ) =>
    (...args: Args): Work<A> =>
        hostWork(
            host.run(
                part,
                {},
                own(...args),
                asked(place, () => ask(...args))
            )
        );

// SAFETY: a plugin in JavaScript can give a value that no type allows, such as a text where a list belongs. It
// is kept as it is, so that the check of the parts (`validate.ts`) refuses it with its own sentence: nothing reads
// it as its type before that check.
const unchecked = <Given>(given: Given) => given as never;

const MADE_WITH = {
    tools: ["haumea/Tool", "haumea.tool"],
    commands: ["haumea/Command", "haumea.command"],
} as const;

/** One declared part bound to the host. A fault of its functions, as their author wrote them, joins the list. */
const boundOne = <Bound>(
    part: DeclaredPart<string, Bound, Erased>,
    host: PluginHost,
    faults: Array<string>
): ReadonlyArray<Bound> => {
    try {
        return [bindTo(part, host)];
    } catch (error) {
        faults.push(error instanceof Error ? error.message : String(error));

        return [];
    }
};

/** The entries of a list, each bound to the host, with a fault for each one that no constructor made. */
const boundList = <Bound>(
    field: keyof typeof MADE_WITH,
    given: ReadonlyArray<object> | undefined,
    host: PluginHost,
    faults: Array<string>
): ReadonlyArray<Bound> | undefined => {
    // A value that is no list stays as it is: the check of the parts says what it must be.
    if (!Array.isArray(given)) return unchecked(given);

    const [tag, constructor] = MADE_WITH[field];

    // The list is read one time: a part that is put into it later is in no list of the host.
    return Array.from(given).flatMap((entry, index): ReadonlyArray<Bound> => {
        // Only a part that the constructor made is bound: an object with the tag of one is not (`made.ts`).
        if (isDeclared(entry, tag))
            // SAFETY: the field names the kind of its entries, and the constructor made this one.
            return boundOne(
                entry as DeclaredPart<string, Bound, Erased>,
                host,
                faults
            );

        faults.push(
            `\`${field}[${index}]\` was not made with \`${constructor}({ ... })\`. Wrap the object in it: the functions of a part return Effects, and the constructor binds them to the plugin.`
        );

        return [];
    });
};

/**
 * The parts of a plugin for one host. The given object is read one time, here, into parts that the host owns:
 * every function is bound to the host, every other value is a copy. What `haumea.plugin` answers is that record,
 * frozen; a change of the given object afterwards changes nothing. Every fault is found before any is told.
 */
const boundParts = (given: PluginParts, host: PluginHost): Contribution => {
    const {
        name,
        api,
        layer: _layer,
        start,
        tools,
        hooks,
        commands,
        notes,
        skills,
        status,
        panels,
        models,
        sources,
        agents,
        // A field that no part has stays, so that the check of the parts names it with the fields that exist.
        ...unknown
    } = written(given);

    const faults: Array<string> = [];
    const bound: Draft<BoundParts> = { ...plain(unknown) };

    if (
        start !== undefined &&
        !Effect.isEffect(start) &&
        !Predicate.isFunction(start)
    )
        faults.push(
            "`start` must be an Effect, such as `start: Effect.acquireRelease(open, close)`."
        );

    if (Predicate.isFunction(start))
        faults.push(
            "`start` is a function. It is an Effect now, run in the plugin's scope when serving starts: `start: Effect.acquireRelease(open, close)`. What it acquires is released at shutdown, in place of the stop function that `start` used to return. Shared clients belong in `layer`."
        );

    if (name !== undefined) bound.name = plain(name);

    if (api !== undefined) bound.api = plain(api);

    if (agents !== undefined) bound.agents = plain(agents);

    const boundTools = boundList<AgentTool>("tools", tools, host, faults);

    if (boundTools !== undefined) bound.tools = boundTools;

    const boundCommands = boundList<PluginCommand>(
        "commands",
        commands,
        host,
        faults
    );

    if (boundCommands !== undefined) bound.commands = boundCommands;

    if (hooks !== undefined) {
        if (isDeclared(hooks, "haumea/Hooks")) {
            const [made] = boundOne<PluginHooks>(hooks, host, faults);

            if (made !== undefined) bound.hooks = made;
        } else
            faults.push(
                '`hooks` was not made with `haumea.hooks({ ... })`. Wrap the object in it: each hook returns an Effect, such as `toolCall: (event) => Effect.succeed({ deny: "why" })`.'
            );
    }

    if (models !== undefined)
        bound.models = !Array.isArray(models)
            ? unchecked(models)
            : Array.from(models).flatMap(
                  (model, index): ReadonlyArray<PluginModel> => {
                      if (isDeclared(model, "haumea/Model"))
                          return boundOne<PluginModel>(model, host, faults);

                      // An endpoint is data: the host keeps its own copy. A function in it is no data.
                      const endpoint = plain(model);

                      if (Predicate.hasProperty(endpoint, "generate")) {
                          faults.push(
                              `\`models[${index}]\` has \`generate\` and was not made with \`haumea.model({ name, generate })\`. Wrap it: \`generate\` returns an Effect of the response, or a Stream of its pieces.`
                          );

                          return [];
                      }

                      return [endpoint];
                  }
              );

    if (sources !== undefined)
        bound.sources = !Array.isArray(sources)
            ? unchecked(sources)
            : Array.from(sources).flatMap(
                  (source): ReadonlyArray<SourceKind> => {
                      if (isDeclared(source, "haumea/Source"))
                          return boundOne<SourceKind>(source, host, faults);

                      // A kind of the full contract is the plugin's own object: the host holds a kind of its
                      // own in its place, whose every part runs through this host (`source.ts`).
                      return [
                          isHostKind(source)
                              ? source
                              : confinedKind(
                                    unconfinedOf(source) ?? source,
                                    host
                                ),
                      ];
                  }
              );

    /**
     * A function of the plugin itself, bound to the host. A value that is no function stays as it is: the check
     * of the parts says what the field must be. A function that cannot be used as written is a fault.
     */
    const run = <Args extends ReadonlyArray<unknown>, A>(
        part: string,
        place: string,
        asks: (...args: Args) => Effect.Effect<A, unknown, Erased>,
        most: number,
        own?: (...args: Args) => Context.Context<never>
    ): ((...args: Args) => Work<A>) => {
        if (!Predicate.isFunction(asks)) return unchecked(plain(asks));

        const fault = functionFault(place, asks, most);

        if (fault !== undefined) faults.push(fault);

        return lifted(host, part, place, asks, own);
    };

    if (notes !== undefined)
        bound.notes = Predicate.isString(notes)
            ? notes
            : run("notes", "The function `notes`", notes, 1, (ticket) =>
                  Context.make(CurrentTicket, ticket)
              );

    if (skills !== undefined)
        bound.skills = !Array.isArray(skills)
            ? unchecked(plain(skills))
            : Array.from(skills).map((entry): PluginSkill => {
                  const skill = written(entry);

                  // An entry that is no object stays: the check of the parts says what it must be.
                  if (typeof skill !== "object" || skill === null)
                      return unchecked(skill);

                  const { text, ...data } = skill;

                  // SAFETY: the copy has the fields the author wrote; the check of the parts reads each one.
                  const copy = plain(data) as Omit<PluginSkill, "text">;

                  return Predicate.isString(text)
                      ? { ...copy, text }
                      : {
                            ...copy,
                            text: run(
                                `skill.${skill.name}`,
                                `\`text\` of the skill ${skill.name}`,
                                text,
                                0
                            ),
                        };
              });

    if (status !== undefined)
        bound.status = run("status", "The function `status`", status, 0);

    if (panels !== undefined)
        bound.panels = !Array.isArray(panels)
            ? unchecked(plain(panels))
            : Array.from(panels).map((entry): PluginPanel => {
                  const panel = written(entry);

                  if (typeof panel !== "object" || panel === null)
                      return unchecked(panel);

                  const { render, ...data } = panel;

                  return {
                      // SAFETY: the copy has the fields the author wrote; the check of the parts reads each.
                      ...(plain(data) as Omit<PluginPanel, "render">),
                      render: run(
                          `panel.${panel.id}`,
                          `\`render\` of the panel ${panel.id}`,
                          render,
                          0
                      ),
                  };
              });

    if (faults.length > 0) throw new PluginFaults(faults);

    return definePlugin(bound, host);
};

/** The parts of a plugin that the host itself puts together, such as one Source kind answered alone. */
export const hostPlugin = (parts: PluginParts): Contribution =>
    boundParts(parts, pluginHost({ layer: parts.layer }));

/**
 * The parts of a plugin: `haumea.plugin({ layer, tools, hooks, ... })`. A part that requires a service that
 * neither the Layer nor haumea gives does not compile, and the message names the part and the service.
 */
export const declarePlugin = <const P extends PluginParts>(
    parts: P & AllProvided<P>
): Contribution => {
    // Read one time: the host and the parts get the same Layer and the same start.
    const given: PluginParts = written(parts);

    return boundParts(
        given,
        pluginHost({
            layer: given.layer,
            start: Effect.isEffect(given.start) ? given.start : undefined,
        })
    );
};

/** Whether `make` answered parts that `haumea.plugin` bound already, and not parts to bind. */
const isContribution = (
    made: PluginParts | Contribution
): made is Contribution => isBound(made);

/** The parts of a plugin with settings: the settings class in place of a name. */
export interface ConfiguredParts extends Omit<PluginParts, "name"> {
    /** The settings class. Its name is the plugin's name, and the key of its entry in `pluginSettings`. */
    readonly settings: SettingsClass<Erased, string, Erased>;
}

/** The settings class of a plugin with its types, and the function that builds the parts from the settings. */
interface WithSettings<Self, S, Made> {
    readonly settings: SettingsClass<Self, string, S>;
    /**
     * Build the parts from the decoded settings, in place of giving them next to `settings`. Use it when the DATA
     * of a part needs a setting: the `url` of an endpoint model, a description, the kinds of Source a plugin has.
     * Return the parts themselves, whose functions can read the settings from the closure or as the service;
     * or `haumea.plugin({ ... })`, whose functions read them from the closure.
     */
    readonly make?: (settings: S) => Made | Contribution;
}

/** What `haumea.configure` took until 2026-12-01, for the sentence that says what to write now. */
const OLD_CONFIGURE =
    '`haumea.configure({ name, settings, make })` changed: the name and the Schema of the settings are one service class now. Write `class MySettings extends haumea.Settings()("my-plugin", haumea.Schema.Struct({ ... })) {}` and give `settings: MySettings`. Then either give the parts next to it (`tools`, `hooks`, ...), where a part reads the settings with `const settings = yield* MySettings`, or keep `make: (settings) => ({ tools: [ ... ] })`.';

/** The fields that stand next to `make`: every other part comes out of `make`. */
const BESIDE_MAKE: ReadonlySet<string> = new Set(["settings", "make", "api"]);

/**
 * A plugin that needs settings: `haumea.configure({ settings: MySettings, tools, ... })`. The host decodes the
 * plugin's entry of `pluginSettings` with the Schema of the settings class, and every part, the Layer too, reads
 * the value as that service. With `make`, the parts are built from the decoded value instead.
 */
export const declareConfigured = <
    Self,
    S,
    const P extends ConfiguredParts,
    const Made extends PluginParts = Record<never, never>,
>(
    parts: P &
        WithSettings<Self, S, Made> &
        AllProvided<P> &
        AllProvided<
            Made & { readonly settings: SettingsClass<Self, string, S> }
        >
): ConfiguredPlugin => {
    const declared: ConfiguredParts & WithSettings<Self, S, Made> = parts;
    const { settings: tag, make, ...rest } = declared;

    if (
        !Predicate.hasProperty(tag, "plugin") ||
        !Predicate.hasProperty(tag, "schema") ||
        Predicate.hasProperty(parts, "name")
    )
        throw new TypeError(OLD_CONFIGURE);

    const beside = Object.keys(parts).filter((key) => !BESIDE_MAKE.has(key));

    if (make !== undefined && beside.length > 0)
        throw new TypeError(
            `\`haumea.configure\` of the plugin ${tag.plugin} has \`make\` and also ${beside.map((key) => `\`${key}\``).join(", ")}. Give the parts next to \`settings\`, or return all of them from \`make\`: not both.`
        );

    return configured({
        name: tag.plugin,
        settings: tag.schema,
        make: (settings) => {
            const answered: PluginParts | Contribution | undefined =
                make?.(settings);

            // `make` declares the parts, as the plugin's own function does: it answers them at once.
            if (Predicate.isPromiseLike(answered) || Effect.isEffect(answered))
                throw new TypeError(
                    `\`make\` of the plugin ${tag.plugin} answered ${Effect.isEffect(answered) ? "an Effect" : "a promise"}. It must answer the parts themselves, such as { tools: [ ... ] }, without \`async\`. Work that the plugin does when it starts belongs in \`layer\` or \`start\`, which are Effects.`
                );

            // Parts that `haumea.plugin` made are bound already: their functions read the settings from the
            // closure of `make`.
            if (answered !== undefined && isContribution(answered))
                return answered;

            const given: PluginParts =
                answered === undefined ? {} : written(answered);

            const made: PluginParts = written({ ...given, ...rest });

            return boundParts(
                made,
                pluginHost({
                    layer: made.layer,
                    start: Effect.isEffect(made.start) ? made.start : undefined,
                    settings: Context.make(tag, settings),
                })
            );
        },
    });
};
