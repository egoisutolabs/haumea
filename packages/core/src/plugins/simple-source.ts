// Owns the Source kind of `haumea.source`: the simple form, for a webhook or a poll. `declared/parts.ts` declares
// it and binds its Effects; the bound contract is in `source/definition.ts`; this file builds the parts of one
// instance from it: the route (`source/route.ts`), the poll loop (`source/poll.ts`), the sender
// (`source/sender.ts`), the rows it listens to, the thread it binds and its notes.
import { Effect, Schema } from "effect";
import {
    decodedSettings,
    settingsDocument,
    SourceError,
    type ScopeView,
    type SourceInstance,
    type SourceKind,
    type SourceParts,
} from "../sources/kind.ts";
import { type PluginHost, pluginHost } from "./declared/host.ts";
import { hostError } from "./declared/plain.ts";
import { PluginRedactor, type Redactor } from "./redact.ts";
import { checkedSource, type SimpleSource } from "./source/definition.ts";
import { triggerEvent } from "./source/event.ts";
import { pollLoop, pollTurn } from "./source/poll.ts";
import { instanceRoute, routes, SECRET_HEADER } from "./source/route.ts";
import { sender } from "./source/sender.ts";

export {
    type PluginMessage,
    type PollTurn,
    type SendRefusal,
    type SimpleSource,
    type SourceRoute,
    type SourceRows,
} from "./source/definition.ts";

export {
    eventTrigger,
    PluginEvent,
    type PluginApproval,
    type PluginClosed,
    type PluginReopened,
    type PluginRespond,
    type ReceiveAnswer,
} from "./source/event.ts";

export {
    hmac,
    sharedSecret,
    signatureMatches,
    type HmacOptions,
    type PluginRequest,
    type Signature,
    type Verdict,
    type Verify,
} from "./source/verify.ts";

/** The rows an instance listens to: the declared ones, or every row when the kind declares none. */
const scopeOf =
    <S>(source: SimpleSource<S>) =>
    (row: string): ScopeView => {
        if (source.rows === undefined)
            return { listened: true, observed: true };

        const declared = Object.hasOwn(source.rows, row)
            ? source.rows[row]
            : undefined;

        return {
            listened: declared !== undefined,
            observed: declared?.observed ?? false,
        };
    };

/** The thread a Ticket opened on a Trigger owns, in the host's words: only for this instance's own Triggers. */
const bindsOf = <S>(
    source: SimpleSource<S>,
    id: string
): SourceParts["binds"] => {
    const binds = source.binds;

    return binds === undefined
        ? undefined
        : (trigger) => {
              if (trigger.source !== id) return undefined;

              const thread = binds(triggerEvent(trigger, id));

              return typeof thread === "string" && thread !== ""
                  ? `${id}:${thread}`
                  : undefined;
          };
};

/** The parts of an instance: a route when the kind receives, a sender when it sends. */
const partsOf = <S>(
    source: SimpleSource<S>,
    instance: SourceInstance<S>,
    redact: Redactor
): SourceParts | SourceError => {
    // A route without a secret would answer 401 to every request, and say nothing: refuse the instance instead.
    if (
        source.receive !== undefined &&
        source.verify === undefined &&
        (source.secret?.(instance.settings) ?? "") === ""
    )
        return new SourceError({
            source: instance.id,
            message: `The ${source.kind} Source ${instance.id} receives events and has no secret: the kind must give \`secret\`, and the settings a value that is not empty. A request sends it in the header \`${SECRET_HEADER}\`. A kind whose provider signs its requests gives \`verify\` in place of \`secret\`.`,
        });

    const binds = bindsOf(source, instance.id);
    const send = source.send;

    const base: SourceParts = {
        scope: scopeOf(source),
        notes:
            source.notes ??
            `${instance.id} (${source.kind}): Thread keys are "${instance.id}:<thread>".`,
    };

    const bound: SourceParts = binds === undefined ? base : { ...base, binds };

    const received: SourceParts =
        source.receive === undefined
            ? bound
            : {
                  ...bound,
                  route: instanceRoute(source, instance.id),
                  routes: routes(source, instance, redact),
              };

    const { poll } = source;

    const polled: SourceParts =
        poll === undefined
            ? received
            : {
                  ...received,
                  poll: pollTurn(source, instance, poll),
                  run: pollLoop(source, instance, poll, redact),
              };

    return send === undefined
        ? polled
        : {
              ...polled,
              channel: Effect.succeed(sender(source, instance, send)),
          };
};

/**
 * The Source kind of a bound simple definition. A wrong definition throws here, when the plugin loads, with a sentence that
 * names the field. The kind is the host's own: its route, its poll loop and its sender are the host's code, which
 * stores every event through the Inbox, and each function of the plugin inside them runs through the plugin's
 * host. The Schema of the settings is the plugin's, so an instance's settings are decoded in the plugin's fiber.
 */
export const simpleSource = <S>(
    definition: SimpleSource<S>,
    host: Pick<PluginHost, "step"> = pluginHost()
): SourceKind => {
    const source = checkedSource(definition);
    const settingsSchema = settingsDocument(source.settings);

    const kind: SourceKind = {
        kind: source.kind,
        description: source.description,
        setup: source.setup,
        settingsSchema,
        load: (id, raw) =>
            Effect.gen(function* () {
                // The redactor of the plugin is known when an instance loads: the route tells a sender nothing
                // secret.
                const redact = yield* PluginRedactor;

                const settings = yield* host.step(
                    Effect.mapError(
                        decodedSettings(
                            source.kind,
                            source.settings,
                            settingsSchema,
                            id,
                            raw
                        ),
                        hostError
                    ),
                    // The decoded settings are the plugin's own value: only its functions read them.
                    { ownAnswer: true }
                );

                const made = partsOf(source, { id, settings }, redact);

                return made instanceof SourceError
                    ? yield* made
                    : { id, kind: source.kind, ...made };
            }),
    };

    return hostKind(kind);
};

/** The kinds that the host built itself. A kind that a plugin wrote is not among them. */
const hostKinds = new WeakSet<object>();

const hostKind = (kind: SourceKind): SourceKind => {
    hostKinds.add(kind);

    return Object.freeze(kind);
};

/** Whether the host built this kind itself, so that every function of a plugin in it runs through a host. */
export const isHostKind = <Kind extends object>(kind: Kind): boolean =>
    hostKinds.has(kind);

/** Settings without a form: whatever the config gives. For a kind that checks them itself, or has none. */
export const anySettings = Schema.Record(Schema.String, Schema.Json);
