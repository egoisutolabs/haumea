// The Microsoft Teams Source kind: Bot Framework activities in, conversation replies and approval cards out.
// The parts are in `teams/`; this file defines the kind and exports the parts under their one known path.
import { routePath } from "@haumea/core/plugin";
import type { Plugin } from "@haumea/core/plugin";
import { defineSource } from "@haumea/core/plugin";
import { routes } from "./route.ts";
import { channel } from "./sender.ts";
import { TeamsSettings } from "./settings.ts";

export { Activity, channelOf, toTrigger } from "./activity.ts";

export { MESSAGE_CHARS } from "./sender.ts";

export { TeamsSettings } from "./settings.ts";

/** The Teams kind. */
export const TeamsKind = defineSource({
    kind: "teams",
    description:
        "Microsoft Teams through an Azure Bot: channel mentions and direct chats in, replies and approval cards out.",
    settings: TeamsSettings,
    setup: (prefix) => ({
        settings: {
            appId: `env:${prefix}_APP_ID`,
            appPassword: `env:${prefix}_APP_PASSWORD`,
            tenantId: `env:${prefix}_TENANT_ID`,
        },
        policy: { allowed: [], bots: [], admission: {} },
        people: true,
        next: "Set the messaging endpoint of the Azure Bot to <route>.",
    }),
    make: (instance) => ({
        route: routePath(instance.settings.path ?? `/sources/${instance.id}`),
        routes: routes(instance),
        channel: channel(instance),
        scope: (row) => ({
            listened: true,
            observed: (instance.settings.observedRows ?? []).includes(row),
        }),
        notes: `${instance.id} (Microsoft Teams): Thread keys are "${instance.id}:<conversation id>". A channel reply chain is one Thread.`,
    }),
});

/** The plugin: what `haumea` loads, the same way as a plugin file of a person's setup. */
const plugin: Plugin = () => TeamsKind;

export default plugin;
