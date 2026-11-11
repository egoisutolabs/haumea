// The Source plugin contract: one kind per provider (Teams, Slack, Datadog, a webhook), and instances from config.
import { Data, Effect, Schema, type Layer, type Scope } from "effect";
import type { HttpClient, HttpRouter } from "effect/http";
import type { ChannelError, OutboundMessage } from "../core/ports.ts";
import type { Trigger } from "../core/models/trigger.ts";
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
    /** HTTP routes that receive events, such as a webhook. */
    readonly routes?: Layer.Layer<
        never,
        SourceError,
        HttpRouter.HttpRouter | IntakeServices
    >;
    /** A long-lived intake, such as a socket, a gateway or a poll loop. It runs in the background. */
    readonly run?: Effect.Effect<void, never, IntakeServices | Scope.Scope>;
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
}

/** A registered kind. `load` decodes the instance settings strictly, and builds the instance. */
export interface SourceKind {
    readonly kind: string;
    readonly description: string;
    readonly load: (
        id: string,
        settings: Readonly<Record<string, Schema.Json>>
    ) => Effect.Effect<LoadedSource, SourceError>;
}

/** The parts of a running instance that a kind builds, after its settings decode. */
export type SourceParts = Omit<LoadedSource, "id" | "kind">;

/**
 * Define a kind from its settings schema. A settings key that the schema does not know is an error. `make` answers
 * a `SourceError` for settings that decode and still cannot work: the instance does not load, and the start says why.
 */
export const defineSource = <S, I>(definition: {
    readonly kind: string;
    readonly description: string;
    readonly settings: Schema.Codec<S, I>;
    readonly make: (instance: SourceInstance<S>) => SourceParts | SourceError;
}): SourceKind => ({
    kind: definition.kind,
    description: definition.description,
    load: (id, raw) =>
        Schema.decodeUnknownEffect(definition.settings, {
            onExcessProperty: "error",
        })(raw).pipe(
            Effect.mapError(
                (error) =>
                    new SourceError({
                        source: id,
                        message: `The settings of ${definition.kind} Source ${id} are not valid: ${String(error)}`,
                    })
            ),
            Effect.flatMap((settings) => {
                const made = definition.make({ id, settings });

                return made instanceof SourceError
                    ? Effect.fail(made)
                    : Effect.succeed({ id, kind: definition.kind, ...made });
            })
        ),
});

/** The default scope rule: the Source listens to every scope it produces, and receives only what it is sent. */
export const listensToAll = (): ScopeView => ({
    listened: true,
    observed: false,
});

/** An HTTP route path: always one leading slash. */
export const routePath = (path: string): `/${string}` =>
    `/${path.replace(/^\/+/, "")}`;
