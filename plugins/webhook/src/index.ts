// The webhook Source kind: any JSON POST becomes a Trigger through templates. Jenkins, GitHub and others need no code.
// The templates and the route are in `webhook/`; this file has the settings, the Trigger and the kind.
import type { Plugin } from "@haumea/core/plugin";
import { Schema } from "effect";
import { ChannelRef } from "@haumea/core/plugin";
import type { Signal, Trigger } from "@haumea/core/plugin";
import { defineSource, type SourceInstance } from "@haumea/core/plugin";
import { webhookRoutes } from "@haumea/core/plugin";
import { fill } from "@haumea/core/plugin";

/**
 * Webhook settings. A template is text with `{path.to.field}` parts, read from the JSON body.
 * Example for Jenkins: `thread: "jenkins:{job.name}"`, `text: "{job.name} #{build.number}: {build.status}"`.
 */
export const WebhookSettings = Schema.Struct({
    /** The shared secret. The request must send it in `header`. */
    secret: Schema.String,
    header: Schema.optionalKey(Schema.String),
    /** The route path. The default is `/sources/<id>`. */
    path: Schema.optionalKey(Schema.String),
    /**
     * The Trigger id, for a second copy of the same event to have no effect. The default is a hash of the body:
     * a redelivery is the same event, and two events with the same body are one.
     */
    id: Schema.optionalKey(Schema.String),
    thread: Schema.String,
    text: Schema.String,
    /** The admission-table row of every event of this Source. The default is `events`. */
    row: Schema.optionalKey(Schema.String),
    /** The sender's id. Without it, each event is senderless, as an alert is. */
    sender: Schema.optionalKey(Schema.String),
    /** Facts for agents, such as `{ "pr": "{pull_request.number}" }`. */
    meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    /** Where replies about these events go, such as a Teams conversation of another Source. */
    notify: Schema.optionalKey(ChannelRef),
    /**
     * How an event says that the state it reports is good or bad again, for Tickets that wait for confirmation.
     * Example for Jenkins: `{ "value": "{build.status}", "recovered": ["SUCCESS"], "failing": ["FAILURE"] }`.
     */
    signal: Schema.optionalKey(
        Schema.Struct({
            value: Schema.String,
            recovered: Schema.Array(Schema.String),
            failing: Schema.Array(Schema.String),
        })
    ),
});

export type WebhookSettings = typeof WebhookSettings.Type;

/** Translate a webhook body into a Trigger of the instance. */
export const eventTrigger = (
    body: Schema.Json,
    instance: SourceInstance<WebhookSettings>,
    at: string,
    fallbackId: string
): Trigger => {
    const { id, settings } = instance;

    const sender =
        settings.sender === undefined ? "" : fill(settings.sender, body);

    const eventId =
        settings.id === undefined ? fallbackId : fill(settings.id, body);

    const meta = Object.fromEntries(
        Object.entries(settings.meta ?? {}).map(([key, template]) => [
            key,
            fill(template, body),
        ])
    );

    const base: Trigger = {
        id: `${id}:${eventId}`,
        source: id,
        threads: [`${id}:${fill(settings.thread, body)}`],
        actor: {
            source: id,
            id: sender,
            human: false,
            name: sender === "" ? id : sender,
        },
        scope: { row: settings.row ?? "events", observed: true },
        text: fill(settings.text, body),
        channels: settings.notify === undefined ? [] : [settings.notify],
        at,
    };

    const withMeta = Object.keys(meta).length === 0 ? base : { ...base, meta };
    const signal = signalOf(settings, body);

    return signal === undefined ? withMeta : { ...withMeta, signal };
};

/** The signal of an event by the `signal` settings, if any. */
export const signalOf = (
    settings: WebhookSettings,
    body: Schema.Json
): Signal | undefined => {
    if (settings.signal === undefined) return undefined;

    const value = fill(settings.signal.value, body).trim();

    if (settings.signal.recovered.includes(value)) return "recovered";

    return settings.signal.failing.includes(value) ? "failing" : undefined;
};

/** The webhook kind. */
export const WebhookKind = defineSource({
    kind: "webhook",
    description:
        "Any JSON POST with a shared secret, mapped to a Trigger through templates. For Jenkins, GitHub and others.",
    settings: WebhookSettings,
    make: (instance) => ({
        routes: webhookRoutes(
            instance,
            (settings) => settings.secret,
            instance.settings.header ?? "x-haumea-token",
            (body, at, fallbackId) =>
                eventTrigger(body, instance, at, fallbackId),
            instance.settings.path
        ),
        scope: (row) => ({
            listened: row === (instance.settings.row ?? "events"),
            observed: true,
        }),
        notes: `${instance.id} (webhook): Thread keys are "${instance.id}:${instance.settings.thread}", filled from each event.`,
    }),
});

/** The plugin: what `haumea` loads, the same way as a plugin file of a person's setup. */
const plugin: Plugin = () => WebhookKind;

export default plugin;
