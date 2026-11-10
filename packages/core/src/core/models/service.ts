// A service the team maintains, as the catalog (`app/catalog.ts`) lists it: where its code, monitors, jobs and people are.
import { Schema } from "effect";

export const Service = Schema.Struct({
    name: Schema.String,
    description: Schema.optionalKey(Schema.String),
    /** The GitHub repository of the service's code, `owner/name`. */
    repo: Schema.optionalKey(Schema.String),
    /** The Datadog service name, for logs and monitors. */
    datadogService: Schema.optionalKey(Schema.String),
    /** The Jenkins jobs of the service. */
    jenkinsJobs: Schema.optionalKey(Schema.Array(Schema.String)),
    /** The people who own it, as the team names them. */
    owners: Schema.optionalKey(Schema.Array(Schema.String)),
    /** The conversation of the service's team, such as its Teams channel. */
    channel: Schema.optionalKey(Schema.String),
});

export type Service = typeof Service.Type;
