// The webhook Source kind: any JSON POST becomes a Trigger through templates. Jenkins, GitHub and others need no code.
// This file holds the settings of a template-based webhook Source, the translation and the kind.
import { Schema } from "effect";
import {
    ChannelRef,
    routePath,
    type Plugin,
    type Signal,
    type Trigger,
    defineSource,
    type SourceInstance,
    webhookRoutes,
    fill,
    UnusableEvent,
} from "@haumea/core/plugin";

/** An optional setting with the sentence an editor shows for it. */
const said = <S extends Schema.Top>(schema: S, description: string) =>
    Schema.optionalKey(schema.annotate({ description }));

/**
 * Webhook settings. A template is text with `{path.to.field}` parts, read from the JSON body.
 * Example for Jenkins: `thread: "jenkins:{job.name}"`, `text: "{job.name} #{build.number}: {build.status}"`.
 */
export const WebhookSettings = Schema.Struct({
    secret: Schema.String.annotate({
        description:
            "The shared secret. Each request must send it as the value of the header. Use env:NAME.",
    }),
    header: said(
        Schema.String,
        "The name of the header that carries the secret. The default is x-haumea-token."
    ),
    path: said(Schema.String, "The route path. The default is /sources/<id>."),
    // A redelivery is the same event, and two events with the same body are one.
    id: said(
        Schema.String,
        "Template of the event's id, so that a second copy of an event has no effect. The default is a hash of the body."
    ),
    thread: Schema.String.annotate({
        description:
            "Template of the Thread an event belongs to, such as jenkins:{job.name}. Events of one Thread are one conversation.",
    }),
    text: Schema.String.annotate({
        description:
            "Template of the event's text, which haumea judges, such as {job.name} #{build.number}: {build.status}.",
    }),
    row: said(
        Schema.String,
        "The admission-table row of every event of this Source. The default is events."
    ),
    sender: said(
        Schema.String,
        "Template of the sender's id, which the Policy's bots list names (haumea policy bot <source> <id>). Without it each event has no sender, as an alert."
    ),
    meta: said(
        Schema.Record(Schema.String, Schema.String),
        'Templates of facts for rules and agents, by key, such as { "pr": "{pull_request.number}" }.'
    ),
    notify: said(
        ChannelRef,
        "Where replies about these events go, such as a Teams conversation of another Source."
    ),
    // Example for Jenkins: `{ "value": "{build.status}", "recovered": ["SUCCESS"], "failing": ["FAILURE"] }`.
    signal: said(
        Schema.Struct({
            value: Schema.String.annotate({
                description:
                    "Template of the value that is compared, such as {build.status}.",
            }),
            recovered: Schema.Array(Schema.String).annotate({
                description:
                    'The values that say the state is good again, such as ["SUCCESS"].',
            }),
            failing: Schema.Array(Schema.String).annotate({
                description:
                    'The values that say the state is bad, such as ["FAILURE"].',
            }),
        }),
        "How an event says that the state it reports is good or bad, for rules and for Tickets that wait for a recovery."
    ),
});

/** Decoded webhook settings. */
export type WebhookSettings = typeof WebhookSettings.Type;

const PLACE = /\{[^{}]+\}/g;

/** Whether a template names fields and the body has none of them. A template of fixed text always finds its text. */
const foundNothing = (template: string, body: Schema.Json): boolean => {
    const places = template.match(PLACE) ?? [];

    return (
        places.length > 0 && places.every((place) => fill(place, body) === "")
    );
};

/**
 * Why a body cannot be an event of this instance, or nothing. An event needs a Thread and a text: when the
 * `thread` or the `text` template finds no field of the body, the event would be empty, and nobody would see why.
 * The usual cause is a template that does not fit the sender's body.
 */
export const unusable = (
    body: Schema.Json,
    { id, settings }: SourceInstance<WebhookSettings>
): UnusableEvent | undefined => {
    const empty = (["thread", "text"] as const).filter((name) =>
        foundNothing(settings[name], body)
    );

    return empty.length === 0
        ? undefined
        : new UnusableEvent({
              reason: `${empty.map((name) => `The template \`${name}\` ("${settings[name]}") found none of its fields in the body.`).join(" ")} The event was not stored. Send a body with these fields, or change the template in the config: sources.${id}.settings.${empty[0] ?? "text"}.`,
          });
};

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
    setup: (prefix) => ({
        settings: {
            secret: `env:${prefix}_SECRET`,
            thread: "{thread}",
            text: "{text}",
        },
        policy: {
            allowed: [],
            bots: [],
            admission: { events: { unlistedUnaddressed: "inferred" } },
        },
        people: false,
        machines: true,
        next: `Send JSON to <route> with the header x-haumea-token, whose value is the secret ${prefix}_SECRET. Change \`thread\` and \`text\` in the config to the fields of your events.`,
        example: (url, secret) => [
            `A test event, once haumea serves and the shell has the secret as \$${secret}:`,
            `  curl -X POST ${url} -H "x-haumea-token: \$${secret}" -H "content-type: application/json" -d '{"thread":"test","text":"A test event."}'`,
            "It answers 202 when the event is stored. The event shows up in the dashboard's activity.",
        ],
    }),
    make: (instance) => ({
        route: routePath(instance.settings.path ?? `/sources/${instance.id}`),
        routes: webhookRoutes(
            instance,
            (settings) => settings.secret,
            instance.settings.header ?? "x-haumea-token",
            (body, at, fallbackId) =>
                unusable(body, instance) ??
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
