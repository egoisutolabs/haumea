// The settings of the Teams kind.
import { Schema } from "effect";

/** Teams settings. `observedRows` lists the channels where the bot receives every message (RSC permission). */
export const TeamsSettings = Schema.Struct({
    appId: Schema.String.annotate({
        description:
            "The Microsoft App ID of the bot, from its Azure Bot resource.",
    }),
    appPassword: Schema.String.annotate({
        description:
            "The client secret of the bot's app registration. Use env:NAME.",
    }),
    tenantId: Schema.String.annotate({
        description:
            "The id of your Microsoft Entra tenant. Messages of another tenant are refused.",
    }),
    observedRows: Schema.optionalKey(
        Schema.Array(Schema.String).annotate({
            description:
                "The channels where the bot gets every message, not only the ones that mention it. Each is a row of the admission table.",
        })
    ),
    path: Schema.optionalKey(
        Schema.String.annotate({
            description:
                "The path of the bot's messaging endpoint. The default is /sources/<id>.",
        })
    ),
});

export type TeamsSettings = typeof TeamsSettings.Type;
