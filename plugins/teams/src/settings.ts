// The settings of the Teams kind.
import { Schema } from "effect";

/** Teams settings. `observedRows` lists the channels where the bot receives every message (RSC permission). */
export const TeamsSettings = Schema.Struct({
    appId: Schema.String,
    appPassword: Schema.String,
    tenantId: Schema.String,
    observedRows: Schema.optionalKey(Schema.Array(Schema.String)),
    /** The messaging endpoint path. The default is `/sources/<id>`. */
    path: Schema.optionalKey(Schema.String),
});

export type TeamsSettings = typeof TeamsSettings.Type;
