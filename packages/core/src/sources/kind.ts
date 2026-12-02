// The Source plugin contract: one kind per provider (Teams, Slack, Datadog, a webhook), and instances from config.
import { Data, Effect, Schema } from "effect";
import type { JsonSchema, Layer, Scope } from "effect";
import type { HttpClient, HttpRouter } from "effect/http";
import type { ChannelError, OutboundMessage } from "../core/ports.ts";
import type { Trigger } from "../core/models/trigger.ts";
import type { SourcePolicy } from "../core/policy/config.ts";
import { refusedSettingsMistakes } from "../app/config/settings.ts";
import { STRICT } from "../plugins/fault.ts";
import type { Inbox } from "./inbox.ts";

/** One configured instance of a kind. The id is opaque: it is the Source of each Trigger and its Policy part. */
export interface SourceInstance<S> {
    readonly id: string;
    readonly settings: S;
}

/** Whether a Source receives a receiving scope, and whether it receives every message there. */
export interface ScopeView {
    readonly listened: boolean;
    readonly observed: boolean;
}

/** The write side of a running Source. */
export interface Sender {
    readonly send: (
        message: OutboundMessage
    ) => Effect.Effect<void, ChannelError>;
    /** True when the channel shows Approve and Deny buttons. Else the host adds a text instruction. */
    readonly buttons: boolean;
    /** The most characters of one message's text that the Source accepts. */
    readonly maxChars: number;
}

/** A Source instance could not start, such as for settings that do not decode. */
export class SourceError extends Data.TaggedError("SourceError")<{
    readonly source: string;
    readonly message: string;
}> {}

/** What the services of an intake may need. Each kind provides the rest itself. */
export type IntakeServices = Inbox | HttpClient.HttpClient;

/** What one running Source instance offers. Each part is optional, except the scope rule and the notes. */
export interface LoadedSource {
    readonly id: string;
    readonly kind: string;
    /** The HTTP path this instance receives on. Defaults to `/sources/<id>` when routes exist. */
    readonly route?: string;
    /** HTTP routes that receive events, such as a webhook. */
    readonly routes?: Layer.Layer<
        never,
        SourceError,
        HttpRouter.HttpRouter | IntakeServices
    >;
    /** A long-lived intake, such as a socket, a gateway or a poll loop. It runs in the background. */
    readonly run?: Effect.Effect<void, never, IntakeServices | Scope.Scope>;
    /**
     * One turn of an intake that asks its provider at an interval: how many answers the turn stored, or why it
     * failed. `run` repeats it; a test runs it once.
     */
    readonly poll?: Effect.Effect<number, string, IntakeServices>;
    /** The receiving scopes the Source listens to. Revalidation of a Mandate reads it. */
    readonly scope: (row: string) => ScopeView;
    /** The write side, built one time at start. A Source without a channel cannot receive replies. */
    readonly channel?: Effect.Effect<
        Sender,
        SourceError,
        HttpClient.HttpClient | Scope.Scope
    >;
    /** Facts for agents, such as the form of the Source's Thread keys. */
    readonly notes: string;
    /** The Thread of a Trigger that a Ticket opened on it owns, such as the pull request a conversation is about. */
    readonly binds?: (trigger: Trigger) => string | undefined;
    /** Set by the host for a plugin's Source: replaces that plugin's secrets in a message that names the route. */
    readonly redact?: (text: string) => string;
}

/** Starting settings and Policy for a new instance, before its secrets are set. */
export interface SourceSetup {
    readonly settings: Readonly<Record<string, Schema.Json>>;
    readonly policy: SourcePolicy;
    /** People need an allowed identity before they can ask for work. */
    readonly people: boolean;
    /**
     * True when every sender of the kind is a machine, such as a build server or a monitor. The allowed list is for
     * people, so the command points a person who adds such a sender to the bots list (`haumea policy bot`).
     */
    readonly machines?: boolean;
    /** Instructions for the operator. `<route>` stands for the instance's URL. */
    readonly next: string;
    /**
     * One request that sends a test event, as the lines to print: a line to copy, such as a `curl`, and what to
     * know about it. `url` is where this computer serves the instance; `secret` is the name of its first secret.
     * It must fit the starting settings, so that a new instance accepts it.
     */
    readonly example?: (url: string, secret: string) => ReadonlyArray<string>;
}

/** A registered kind. `load` decodes the instance settings strictly, and builds the instance. */
export interface SourceKind {
    readonly kind: string;
    readonly description: string;
    /** The settings schema for editors, including its local definitions. Absent for an unchecked kind. */
    readonly settingsSchema?: JsonSchema.JsonSchema;
    /** Build a starting config from the instance's secret-name prefix. */
    readonly setup?: ((prefix: string) => SourceSetup) | undefined;
    readonly load: (
        id: string,
        settings: Readonly<Record<string, Schema.Json>>
    ) => Effect.Effect<LoadedSource, SourceError>;
}

/** The parts of a running instance that a kind builds, after its settings decode. */
export type SourceParts = Omit<LoadedSource, "id" | "kind" | "redact">;

/** A settings Schema as the JSON Schema an editor reads, with its local definitions. */
export const settingsDocument = <S, I>(
    settings: Schema.Codec<S, I>
): JsonSchema.JsonSchema => {
    const document = Schema.toJsonSchemaDocument(settings, {
        onExcessProperty: "error",
    });

    return { ...document.schema, $defs: document.definitions };
};

/**
 * The settings of one instance, decoded strictly. Settings that do not fit are one `SourceError` whose sentence
 * names each mistake with its place in the config.
 */
export const decodedSettings = <S, I>(
    kind: string,
    settings: Schema.Codec<S, I>,
    settingsSchema: JsonSchema.JsonSchema,
    id: string,
    raw: Readonly<Record<string, Schema.Json>>
): Effect.Effect<S, SourceError> =>
    Schema.decodeUnknownEffect(
        settings,
        STRICT
    )(raw).pipe(
        Effect.mapError(
            (error) =>
                new SourceError({
                    source: id,
                    message: `The settings of ${kind} Source ${id} are not valid: ${refusedSettingsMistakes(settingsSchema, error, raw, `sources.${id}.settings`, `a ${kind} Source`).join(" ")}`,
                })
        )
    );

/** Define a kind with strict settings. `make` can refuse valid settings that still cannot work. */
export const defineSource = <S, I>(definition: {
    readonly kind: string;
    readonly description: string;
    readonly setup?: SourceKind["setup"];
    readonly settings: Schema.Codec<S, I>;
    readonly make: (instance: SourceInstance<S>) => SourceParts | SourceError;
}): SourceKind => {
    const settingsSchema = settingsDocument(definition.settings);

    return {
        kind: definition.kind,
        description: definition.description,
        setup: definition.setup,
        settingsSchema,
        load: (id, raw) =>
            decodedSettings(
                definition.kind,
                definition.settings,
                settingsSchema,
                id,
                raw
            ).pipe(
                Effect.flatMap((settings) => {
                    const made = definition.make({ id, settings });

                    return made instanceof SourceError
                        ? Effect.fail(made)
                        : Effect.succeed({
                              id,
                              kind: definition.kind,
                              ...made,
                          });
                })
            ),
    };
};

/** The default scope rule: the Source listens to every scope it produces, and receives only what it is sent. */
export const listensToAll = (): ScopeView => ({
    listened: true,
    observed: false,
});

/** An HTTP route path: always one leading slash. */
export const routePath = (path: string): `/${string}` =>
    `/${path.replace(/^\/+/, "")}`;
