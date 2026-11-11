// A Source kind written as plain functions: translate a webhook's body into an event, and send a message. A plugin
// that needs more (a socket, a poll loop, its own routes) uses `defineSource` with the full contract instead.
import { Effect, Option, Schema } from "effect";
import {
    HttpIncomingMessage,
    HttpRouter,
    HttpServerRequest,
    HttpServerResponse,
} from "effect/http";
import { Layer } from "effect";
import { ChannelError } from "../core/ports.ts";
import { Signal, type Trigger } from "../core/models/trigger.ts";
import { bodyLimited } from "../sources/body.ts";
import { Inbox } from "../sources/inbox.ts";
import {
    defineSource,
    routePath,
    SourceError,
    type Sender,
    type SourceInstance,
    type SourceKind,
    type SourceParts,
} from "../sources/kind.ts";
import { bodyId, sameSecret } from "../sources/secret-route.ts";

/** One event as a plugin gives it. The host adds the Source's own id to it: a plugin cannot speak for another. */
export const PluginEvent = Schema.Struct({
    /** The event's own id, for a second copy to have no effect. The default is a hash of the body. */
    id: Schema.optionalKey(Schema.String),
    /** The conversation or object the event belongs to, such as a channel or a monitor. */
    thread: Schema.String,
    text: Schema.String,
    /** Who sent it. No actor: a machine. A person's `id` is what the Policy's allowed list names. */
    actor: Schema.optionalKey(
        Schema.Struct({
            id: Schema.String,
            name: Schema.optionalKey(Schema.String),
            human: Schema.optionalKey(Schema.Boolean),
        })
    ),
    /** Set when a person addressed haumea. */
    addressed: Schema.optionalKey(Schema.Literals(["mention", "direct"])),
    /** The admission-table row. The default is `events`. */
    row: Schema.optionalKey(Schema.String),
    signal: Schema.optionalKey(Signal),
    meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    /** Where the answer goes, as an address `send` understands. The default is the thread. */
    replyTo: Schema.optionalKey(Schema.String),
});

export type PluginEvent = typeof PluginEvent.Type;

/** A message for `send`: where it goes, and what it is. */
export interface PluginMessage {
    readonly id: string;
    readonly address: string;
    readonly text: string;
    readonly purpose: "acknowledgement" | "result" | "attention" | "approval";
}

export interface SimpleSource<S> {
    readonly kind: string;
    readonly description: string;
    /** The shape of the settings of an instance (`haumea.Schema`), or `haumea.anySettings`. */
    readonly settings: Schema.Codec<S, Schema.Json>;
    /** The shared secret a request must send in the header `x-haumea-token`. Needed with `receive`. */
    readonly secret?: (settings: S) => string;
    /** Translate the JSON body of a request into an event, or into nothing to drop it. */
    readonly receive?: (
        body: Schema.Json,
        settings: S
    ) => PluginEvent | undefined;
    /** Send a message. A promise that rejects is tried again later. */
    readonly send?: (message: PluginMessage, settings: S) => Promise<void>;
    readonly maxChars?: number;
    /** Facts for the agents, such as what a thread of this Source is. */
    readonly notes?: string;
}

const HEADER = "x-haumea-token";

/** The Trigger of a plugin's event, with the instance's id on every part that names a Source. */
export const eventTrigger = (
    event: PluginEvent,
    instance: string,
    fallback: {
        readonly id: string;
        readonly at: string;
        readonly answers: boolean;
    }
): Trigger => {
    const trigger: Trigger = {
        id: `${instance}:${event.id ?? fallback.id}`,
        source: instance,
        threads: [`${instance}:${event.thread}`],
        actor: {
            source: instance,
            id: event.actor?.id ?? "",
            human: event.actor?.human ?? false,
            name: event.actor?.name ?? event.actor?.id ?? instance,
        },
        scope: {
            row: event.row ?? "events",
            observed: event.addressed === undefined,
        },
        text: event.text,
        channels: fallback.answers
            ? [{ source: instance, address: event.replyTo ?? event.thread }]
            : [],
        at: fallback.at,
    };

    // Only the facts the event has are on the Trigger.
    return Object.assign(
        trigger,
        event.addressed !== undefined && { addressed: event.addressed },
        event.signal !== undefined && { signal: event.signal },
        event.meta !== undefined && { meta: event.meta }
    );
};

const routes = <S>(source: SimpleSource<S>, instance: SourceInstance<S>) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const inbox = yield* Inbox;

            const handler = Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                const given = Option.fromNullishOr(request.headers[HEADER]);
                const expected = source.secret?.(instance.settings) ?? "";

                if (Option.isNone(given) || !sameSecret(given.value, expected))
                    return HttpServerResponse.empty({ status: 401 });

                const body = yield* HttpIncomingMessage.schemaBodyJson(
                    Schema.Json
                )(request);

                const made = yield* Effect.try(() =>
                    source.receive?.(body, instance.settings)
                );

                // Nothing from the plugin: the event is not for haumea.
                if (made === undefined)
                    return HttpServerResponse.empty({ status: 202 });

                const event =
                    yield* Schema.decodeUnknownEffect(PluginEvent)(made);

                yield* inbox.admit(
                    eventTrigger(event, instance.id, {
                        id: bodyId(body),
                        at: new Date().toISOString(),
                        answers: source.send !== undefined,
                    })
                );

                return HttpServerResponse.empty({ status: 202 });
            }).pipe(
                Effect.catch(() =>
                    Effect.succeed(HttpServerResponse.empty({ status: 400 }))
                )
            );

            return HttpRouter.add(
                "POST",
                routePath(`/sources/${instance.id}`),
                bodyLimited(handler)
            );
        })
    );

const sender = <S>(
    source: SimpleSource<S>,
    instance: SourceInstance<S>,
    send: NonNullable<SimpleSource<S>["send"]>
): Sender => ({
    send: (message) =>
        Effect.tryPromise({
            try: () =>
                send(
                    {
                        id: message.id,
                        address: message.channel.address,
                        text: message.text,
                        purpose: message.purpose,
                    },
                    instance.settings
                ),
            catch: (error) =>
                new ChannelError({
                    channel: message.channel,
                    message: String(error),
                }),
        }),
    buttons: false,
    maxChars: source.maxChars ?? 4000,
});

/** The parts of an instance: a route when the kind receives, a sender when it sends. */
const partsOf = <S>(
    source: SimpleSource<S>,
    instance: SourceInstance<S>
): SourceParts | SourceError => {
    // A route without a secret would answer 401 to every request, and say nothing: refuse the instance instead.
    if (
        source.receive !== undefined &&
        (source.secret?.(instance.settings) ?? "") === ""
    )
        return new SourceError({
            source: instance.id,
            message: `The ${source.kind} Source ${instance.id} receives events and has no secret: the kind must give \`secret\`, and the settings a value that is not empty. A request sends it in the header \`${HEADER}\`.`,
        });

    const base: SourceParts = {
        scope: () => ({ listened: true, observed: true }),
        notes:
            source.notes ??
            `${instance.id} (${source.kind}): Thread keys are "${instance.id}:<thread>".`,
    };

    const send = source.send;

    const received =
        source.receive === undefined
            ? base
            : { ...base, routes: routes(source, instance) };

    return send === undefined
        ? received
        : {
              ...received,
              channel: Effect.succeed(sender(source, instance, send)),
          };
};

/** The Source kind of plain functions. */
export const simpleSource = <S>(source: SimpleSource<S>): SourceKind =>
    defineSource({
        kind: source.kind,
        description: source.description,
        settings: source.settings,
        make: (instance) => partsOf(source, instance),
    });

/** Settings without a shape: whatever the config gives. For a kind that checks them itself, or has none. */
export const anySettings = Schema.Record(Schema.String, Schema.Json);
