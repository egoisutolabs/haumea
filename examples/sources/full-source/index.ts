// Owns the signed case Source and composes its routes, sender and Thread binding.
import { defineSource, listensToAll, type Plugin } from "@haumea/core/plugin";
import { Schema } from "effect";
import { caseRoutes } from "./routes.ts";
import { caseSender } from "./sender.ts";

/** Build the full Source contract with strictly checked instance settings. */
const cases: Plugin = () =>
    defineSource({
        kind: "signed-cases",
        description: "Receive signed case events and reply to their case.",
        settings: Schema.Struct({
            secret: Schema.NonEmptyString,
            endpoint: Schema.NonEmptyString,
        }),
        setup: (prefix) => ({
            settings: {
                secret: `env:${prefix}_SECRET`,
                endpoint: "https://cases.example/replies",
            },
            policy: { allowed: [], bots: [], admission: {} },
            people: false,
            next: "Send signed case events to <route>; add an admission rule first.",
        }),
        make: ({ id, settings }) => ({
            route: `/hooks/${id}/cases`,
            routes: caseRoutes(id, settings.secret),
            channel: caseSender(settings.endpoint, settings.secret),
            scope: listensToAll,
            notes: `Case Threads use ${id}:case:<case number>. Events come from a machine.`,
            binds: (trigger) =>
                trigger.source === id
                    ? trigger.threads.find((thread) =>
                          thread.startsWith(`${id}:case:`)
                      )
                    : undefined,
        }),
    });

export default cases;
