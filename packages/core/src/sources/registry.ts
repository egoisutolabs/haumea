// The registry: the Source instances of the config (each entry loaded with its kind), their routes and background
// intakes, and the Channels port: a message goes to the sender of its Source.
import { Context, Effect, Layer } from "effect";
import { HaumeaConfig } from "../app/config.ts";
import {
    ChannelError,
    Channels,
    type OutboundMessage,
    Bindings,
} from "../core/ports.ts";
import { PluginRedactor, type Redactor } from "../plugins/redact.ts";
import { KINDS } from "./catalog.ts";
import {
    routePath,
    SourceError,
    type LoadedSource,
    type SourceKind,
    type Sender,
} from "./kind.ts";
import { NoSourceRoute } from "./refusal.ts";

/** A loaded instance, and whether the config enables it. */
export interface RunningSource extends LoadedSource {
    readonly enabled: boolean;
}

/** The kinds that plugins add to the catalog. None by default. */
export const PluginKinds = Context.Reference<ReadonlyArray<SourceKind>>(
    "haumea/PluginKinds",
    { defaultValue: () => [] }
);

/** The Source instances of the config, in config order. */
export class Sources extends Context.Service<
    Sources,
    { readonly instances: ReadonlyArray<RunningSource> }
>()("haumea/Sources") {
    /** Load each configured instance with its kind. An unknown kind, or settings that do not decode, stop the start. */
    static readonly layer = Layer.effect(
        Sources,
        Effect.gen(function* () {
            const config = yield* HaumeaConfig;

            return {
                instances: yield* loadInstances(config.sources, [
                    ...KINDS,
                    ...(yield* PluginKinds),
                ]),
            };
        })
    );
}

type SourcesConfig = typeof HaumeaConfig.Service.sources;

/** Two enabled instances cannot receive on the same declared route. */
const sharedRoute = (
    loaded: ReadonlyArray<RunningSource>
): SourceError | undefined => {
    const taken = new Map<string, RunningSource>();

    for (const instance of loaded) {
        if (!instance.enabled || instance.routes === undefined) continue;

        const path = routePath(instance.route ?? `/sources/${instance.id}`);

        const other = taken.get(path);

        if (other !== undefined) {
            // A route can hold a secret of its plugin, such as a token in the path: each instance redacts its own.
            const shown = [other, instance].reduce<string>(
                (text, each) => each.redact?.(text) ?? text,
                path
            );

            return new SourceError({
                source: instance.id,
                message: `The Sources ${other.id} and ${instance.id} both receive on the path ${shown}. Configure a different route for one of them.`,
            });
        }

        taken.set(path, instance);
    }

    return undefined;
};

/** Load the instances of a `sources` config with a catalog of kinds. Two that share a route path stop the start. */
export const loadInstances = (
    sources: SourcesConfig,
    kinds: ReadonlyArray<SourceKind>
) =>
    Effect.gen(function* () {
        const loaded = yield* loadEach(sources, kinds);
        const shared = sharedRoute(loaded);

        return shared === undefined ? loaded : yield* shared;
    });

const loadEach = (sources: SourcesConfig, kinds: ReadonlyArray<SourceKind>) =>
    Effect.forEach(Object.entries(sources), ([id, entry]) =>
        Effect.gen(function* () {
            const kind = kinds.find(
                (candidate) => candidate.kind === entry.kind
            );

            if (kind === undefined) {
                return yield* new SourceError({
                    source: id,
                    message: `Source ${id} has the unknown kind "${entry.kind}". Known kinds: ${kinds.map((item) => item.kind).join(", ")}.`,
                });
            }

            const loaded = yield* kind.load(id, entry.settings ?? {});

            return { ...loaded, enabled: entry.enabled ?? true };
        })
    );

/** Keep routing and delivery flags while removing plugin text from a failure. */
export const redactSender = (sender: Sender, redact: Redactor): Sender => ({
    ...sender,
    send: (message) =>
        sender.send(message).pipe(
            Effect.provideService(PluginRedactor, redact),
            Effect.mapError(
                (error) =>
                    new ChannelError({
                        channel: message.channel,
                        message: redact(error.message),
                        off: error.off === true,
                        rejected: error.rejected === true,
                    })
            )
        ),
});

/** The text that tells a person how to answer an approval on a channel without buttons. */
export const approvalInstruction = (approvalId: string): string =>
    `Reply \`approve ${approvalId}\` or \`deny ${approvalId}\`.`;

/** The mark at the end of a text that was cut. */
const CUT = "…";

/**
 * Cut a text that must stay one message to `max` characters. The end of `text` is replaced by "…"; `tail`, such
 * as the instruction that holds an approval id, is never cut.
 */
export const cutToFit = (text: string, max: number, tail = ""): string => {
    const room = Math.max(0, max - tail.length);

    return text.length <= room
        ? text + tail
        : text.slice(0, Math.max(0, room - CUT.length)).trimEnd() + CUT + tail;
};

/**
 * A message as its sender gets it. The outbox has divided a long text into parts already (`message-parts.ts`),
 * so most messages pass as they are. An approval is one message and is never divided: on a channel without
 * buttons it gets the instruction for a text answer, and a text over the sender's `maxChars` is cut to fit.
 */
export const forSender = (
    message: OutboundMessage,
    sender: Pick<Sender, "buttons" | "maxChars">
): OutboundMessage => {
    const instruction =
        message.purpose === "approval" &&
        message.approvalId !== undefined &&
        !sender.buttons
            ? `\n\n${approvalInstruction(message.approvalId)}`
            : "";

    return instruction === "" && message.text.length <= sender.maxChars
        ? message
        : {
              ...message,
              text: cutToFit(message.text, sender.maxChars, instruction),
          };
};

/**
 * The Channels port on the registry. A message goes to the sender of its Source. A Source that is off, or that has
 * no channel, cannot receive it. A Source listens to a row only when it is enabled and its scope rule accepts the row.
 */
export const SourceChannels = Layer.effect(
    Channels,
    Effect.gen(function* () {
        const { instances } = yield* Sources;
        const senders = new Map<string, Sender>();

        for (const instance of instances) {
            if (instance.enabled && instance.channel !== undefined) {
                senders.set(instance.id, yield* instance.channel);
            }
        }

        const send = (message: OutboundMessage) => {
            const sender = senders.get(message.channel.source);

            if (sender === undefined) {
                return Effect.fail(
                    new ChannelError({
                        channel: message.channel,
                        message: `Source ${message.channel.source} is off, or has no channel.`,
                        off: true,
                    })
                );
            }

            return sender.send(forSender(message, sender));
        };

        const maxChars = (source: string) => senders.get(source)?.maxChars;

        const listening = (source: string, row: string) =>
            Effect.sync(() => {
                const instance = instances.find(
                    (candidate) => candidate.id === source
                );

                return (
                    instance !== undefined &&
                    instance.enabled &&
                    instance.scope(row).listened
                );
            });

        const notes = instances
            .filter((instance) => instance.enabled)
            .map((instance) => instance.notes);

        return { send, maxChars, listening, notes };
    })
);

/** What the routes of the instances need from the HTTP server and the runtime. */
type RouteServices =
    NonNullable<LoadedSource["routes"]> extends Layer.Layer<
        never,
        SourceError,
        infer R
    >
        ? R
        : never;

/** The Bindings port on the registry: the Source of a Trigger says which Thread a Ticket opened on it owns. */
export const SourceBindings = Layer.effect(
    Bindings,
    Effect.map(Sources, ({ instances }) => ({
        ownThread: (trigger) =>
            instances
                .find(
                    (instance) =>
                        instance.enabled && instance.id === trigger.source
                )
                ?.binds?.(trigger),
    }))
);

/** The HTTP routes of the enabled instances, and the 404 of every other path. */
export const SourceRoutes = Layer.unwrap(
    Effect.gen(function* () {
        const { instances } = yield* Sources;

        let routes: Layer.Layer<never, SourceError, RouteServices> =
            NoSourceRoute;

        for (const instance of instances) {
            if (instance.enabled && instance.routes !== undefined)
                routes = Layer.merge(routes, instance.routes);
        }

        return routes;
    })
);

/** The background intakes of the enabled instances, such as sockets and poll loops, forked for the process's life. */
export const SourceRuns = Layer.effectDiscard(
    Effect.gen(function* () {
        const { instances } = yield* Sources;

        for (const instance of instances) {
            if (instance.enabled && instance.run !== undefined)
                yield* Effect.forkScoped(instance.run);
        }
    })
);
