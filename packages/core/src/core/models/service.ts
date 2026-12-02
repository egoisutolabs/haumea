// A service the team maintains, as the catalog (`app/catalog.ts`) lists it: where its code, monitors, jobs and people are.
import { Schema } from "effect";

/** An optional field with the sentence an editor shows for it. */
const said = <S extends Schema.Top>(schema: S, description: string) =>
    Schema.optionalKey(schema.annotate({ description }));

export const Service = Schema.Struct({
    name: Schema.String.annotate({
        description: "The name of the service, as the team says it.",
    }),
    description: said(Schema.String, "What the service does, in one line."),
    repo: said(
        Schema.String,
        "The GitHub repository of the service's code, owner/name."
    ),
    datadogService: said(
        Schema.String,
        "The Datadog service name, for logs and monitors."
    ),
    jenkinsJobs: said(
        Schema.Array(Schema.String),
        "The Jenkins jobs of the service."
    ),
    owners: said(
        Schema.Array(Schema.String),
        "The people who own it, as the team names them."
    ),
    channel: said(
        Schema.String,
        "The conversation of the service's team, such as its Teams channel."
    ),
});

export type Service = typeof Service.Type;
