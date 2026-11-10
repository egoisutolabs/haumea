// The Datadog Source kind: monitor alerts from a Datadog webhook become senderless Triggers on the monitor's Thread.
import type { Plugin } from "@haumea/core/plugin";
import { Schema } from "effect";
import { ChannelRef } from "@haumea/core/plugin";
import type { Signal, Trigger } from "@haumea/core/plugin";
import { defineSource, type SourceInstance } from "@haumea/core/plugin";
import { lookup, webhookRoutes } from "@haumea/core/plugin";

/** The admission-table row of every monitor alert. */
export const MONITORS_ROW = "monitors";

/**
 * Datadog settings. The webhook sends `secret` in the `x-haumea-token` header. Alerts have no conversation
 * of their own, so replies go to `notify`, a Channel of another Source.
 *
 * The webhook payload must be:
 * `{"id":"$ID","monitor":"$ALERT_ID","title":"$EVENT_TITLE","transition":"$ALERT_TRANSITION","body":"$EVENT_MSG","url":"$LINK"}`.
 */
export const DatadogSettings = Schema.Struct({
    secret: Schema.String,
    notify: Schema.optionalKey(ChannelRef),
    path: Schema.optionalKey(Schema.String),
});

export type DatadogSettings = typeof DatadogSettings.Type;

/** What a Datadog alert transition says: `Recovered` is a recovery; `Triggered`, `Re-Triggered` and `Renotify` alert. */
export const transitionSignal = (transition: string): Signal | undefined => {
    const name = transition.trim().toLowerCase();

    if (name === "recovered") return "recovered";

    return ["triggered", "re-triggered", "renotify"].includes(name)
        ? "failing"
        : undefined;
};

/** Translate an alert into a Trigger on the monitor's Thread. */
export const alertTrigger = (
    body: Schema.Json,
    instance: SourceInstance<DatadogSettings>,
    at: string
): Trigger => {
    const { id, settings } = instance;
    const field = (name: string) => lookup(body, name);
    const url = field("url");
    const signal = transitionSignal(field("transition"));

    const trigger: Trigger = {
        id: `${id}:${field("id")}`,
        source: id,
        threads: [`${id}:monitor:${field("monitor")}`],
        actor: { source: id, id: "", human: false, name: "Datadog" },
        scope: { row: MONITORS_ROW, observed: true },
        text: `[${field("transition")}] ${field("title")}\n${field("body")}\n${url}`,
        channels: settings.notify === undefined ? [] : [settings.notify],
        meta: { monitor: field("monitor"), url },
        at,
    };

    return signal === undefined ? trigger : { ...trigger, signal };
};

/** The Datadog kind. */
export const DatadogKind = defineSource({
    kind: "datadog",
    description:
        "Datadog monitor alerts through a webhook. Replies go to the Channel in `notify`.",
    settings: DatadogSettings,
    make: (instance) => ({
        routes: webhookRoutes(
            instance,
            (settings) => settings.secret,
            "x-haumea-token",
            (body, at) => alertTrigger(body, instance, at),
            instance.settings.path
        ),
        scope: (row) => ({ listened: row === MONITORS_ROW, observed: true }),
        notes: `${instance.id} (Datadog): Thread keys are "${instance.id}:monitor:<monitor id>". Follow one to see new alerts of the monitor.`,
    }),
});

/** The plugin: what `haumea` loads, the same way as a plugin file of a person's setup. */
const plugin: Plugin = () => DatadogKind;

export default plugin;
