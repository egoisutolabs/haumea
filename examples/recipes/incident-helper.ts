// An incident helper, as one whole plugin written with Effect: typed settings with a secret, a client as a Layer
// with a finalizer, three tools with typed errors (a read that retries, two writes with the call id as the key),
// a hook that asks a person before a sev1 is opened, and a panel of what this plugin opened.
import {
    type Api,
    ConfirmationRequired,
    PluginData,
    Settings,
    ToolCall,
} from "@haumea/core/plugin";
import { Context, Data, Effect, Layer, Schedule, Schema } from "effect";
import {
    HttpClient,
    type HttpClientError,
    HttpClientRequest,
    type HttpClientResponse,
} from "effect/http";

/** `haumea plugin set incident-helper url=https://incidents.example token=env:INCIDENT_TOKEN` */
export class IncidentSettings extends Settings<IncidentSettings>()(
    "incident-helper",
    Schema.Struct({ url: Schema.String, token: Schema.String })
) {}

// The failures the tools declare. The agent reads each message as the result of a failed call. Of the read it
// changed nothing. Of a write its outcome is unknown, unless the tool lists the tag in `changedNothing`.

export class IncidentNotFound extends Data.TaggedError("IncidentNotFound")<{
    readonly message: string;
}> {}

export class IncidentApiDown extends Data.TaggedError("IncidentApiDown")<{
    readonly message: string;
}> {}

/** A write left this process and its answer was lost: no tool lists it, so the host records the call for a person. */
export class WriteUnclear extends Data.TaggedError("WriteUnclear")<{
    readonly message: string;
}> {}

const Incident = Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    severity: Schema.Literals(["sev1", "sev2", "sev3"]),
    state: Schema.Literals(["open", "mitigated", "closed"]),
});

export type Incident = typeof Incident.Type;

/** The incident system, as the tools use it. A test puts a fake in its place. */
export class IncidentClient extends Context.Service<
    IncidentClient,
    {
        readonly get: (
            id: string
        ) => Effect.Effect<Incident, IncidentNotFound | IncidentApiDown>;
        /** Open an incident once for one key: the provider answers the same incident for the same key. */
        readonly open: (
            key: string,
            fields: Pick<Incident, "title" | "severity">
        ) => Effect.Effect<Incident, WriteUnclear>;
        /** The incident that a key opened, or nothing when the provider never saw the key. */
        readonly opened: (
            key: string
        ) => Effect.Effect<Incident | undefined, IncidentApiDown>;
        readonly note: (
            id: string,
            key: string,
            text: string
        ) => Effect.Effect<void, IncidentNotFound | WriteUnclear>;
    }
>()("incident-helper/IncidentClient") {}

const down = () =>
    new IncidentApiDown({ message: "The incident system did not answer." });

const unclear = (what: string) => () =>
    new WriteUnclear({
        message: `The incident system did not confirm ${what}.`,
    });

const decodeIncident = Schema.decodeUnknownEffect(Incident);

/** The real client: one HTTP client with the token, shared by every call, and a line in the log when it closes. */
export const IncidentClientLive = Layer.effect(
    IncidentClient,
    Effect.gen(function* () {
        const { url, token } = yield* IncidentSettings;

        const http = (yield* HttpClient.HttpClient).pipe(
            HttpClient.mapRequest(HttpClientRequest.bearerToken(token))
        );

        yield* Effect.addFinalizer(() =>
            Effect.logInfo("the incident client closed")
        );

        /** One incident of an answer, or nothing for 404. Every other failure is "the system is down". */
        const incident = (
            response: Effect.Effect<
                HttpClientResponse.HttpClientResponse,
                HttpClientError.HttpClientError
            >
        ): Effect.Effect<Incident | undefined, IncidentApiDown> =>
            Effect.gen(function* () {
                const answer = yield* response;

                if (answer.status === 404) return undefined;

                if (answer.status >= 400) return yield* down();

                return yield* decodeIncident(yield* answer.json);
            }).pipe(Effect.mapError(down));

        return {
            get: (id) =>
                incident(http.get(`${url}/incidents/${id}`)).pipe(
                    Effect.flatMap((found) =>
                        found === undefined
                            ? Effect.fail(
                                  new IncidentNotFound({
                                      message: `No incident ${id}.`,
                                  })
                              )
                            : Effect.succeed(found)
                    )
                ),
            opened: (key) => incident(http.get(`${url}/incidents?key=${key}`)),
            open: (key, fields) =>
                incident(
                    http.execute(
                        HttpClientRequest.post(`${url}/incidents`).pipe(
                            HttpClientRequest.setHeader("idempotency-key", key),
                            HttpClientRequest.bodyJsonUnsafe(fields)
                        )
                    )
                ).pipe(
                    Effect.flatMap((made) =>
                        made === undefined
                            ? Effect.fail(down())
                            : Effect.succeed(made)
                    ),
                    Effect.mapError(unclear("the new incident"))
                ),
            note: (id, key, text) =>
                http
                    .execute(
                        HttpClientRequest.post(
                            `${url}/incidents/${id}/notes`
                        ).pipe(
                            HttpClientRequest.setHeader("idempotency-key", key),
                            HttpClientRequest.bodyJsonUnsafe({ text })
                        )
                    )
                    .pipe(
                        Effect.mapError(unclear("the note")),
                        Effect.flatMap(
                            (
                                answer
                            ): Effect.Effect<
                                void,
                                IncidentNotFound | WriteUnclear
                            > => {
                                if (answer.status === 404)
                                    return Effect.fail(
                                        new IncidentNotFound({
                                            message: `No incident ${id}.`,
                                        })
                                    );

                                return answer.status >= 400
                                    ? Effect.fail(unclear("the note")())
                                    : Effect.void;
                            }
                        )
                    ),
        };
    })
);

const line = (incident: Incident) =>
    `${incident.id} [${incident.severity}, ${incident.state}] ${incident.title}`;

export default function incidentHelper(haumea: Api) {
    /** What this plugin opened, by incident id: the panel reads it, also after a restart. */
    const opened = Effect.map(PluginData, (data) => data.store("opened"));

    return haumea.configure({
        settings: IncidentSettings,
        layer: IncidentClientLive,
        notes: "Incidents: read one with incident_status before you write to it. A sev1 needs a person's approval.",
        tools: [
            haumea.tool({
                name: "incident_status",
                description:
                    "Read one incident: its severity, state and title.",
                parameters: haumea.args({ id: "string" }),
                readOnly: true,
                timeoutSeconds: 20,
                run: ({ id }) =>
                    Effect.gen(function* () {
                        const client = yield* IncidentClient;

                        // The system is often slow for a moment: two more tries, one and two seconds
                        // later. An incident that does not exist is final, and is not tried again.
                        const incident = yield* client.get(id).pipe(
                            Effect.retry({
                                schedule: Schedule.exponential("1 second"),
                                times: 2,
                                while: (failure) =>
                                    failure instanceof IncidentApiDown,
                            })
                        );

                        return { text: line(incident), data: incident };
                    }),
            }),
            haumea.tool({
                name: "incident_open",
                description: "Open an incident for a service that is failing.",
                parameters: haumea.args({
                    title: { type: "string", max: 200 },
                    severity: ["sev1", "sev2", "sev3"],
                }),
                // No `changedNothing`: a lost answer, and a failure to record the incident after it was
                // opened, both leave an incident that may exist. `reconcile` below reads which it is.
                run: (fields) =>
                    Effect.gen(function* () {
                        const call = yield* ToolCall;
                        const client = yield* IncidentClient;

                        yield* call.progress(`opening a ${fields.severity}`);

                        // The call id is the key: a call that runs twice opens one incident.
                        const incident = yield* client.open(call.id, fields);

                        yield* (yield* opened).set(incident.id, incident.title);

                        return {
                            text: `Opened ${line(incident)}`,
                            data: incident,
                        };
                    }),
                // After a restart of haumea: read whether this call's key opened an incident. Never open one.
                reconcile: () =>
                    Effect.gen(function* () {
                        const call = yield* ToolCall;

                        const found = yield* (yield* IncidentClient).opened(
                            call.id
                        );

                        return found === undefined
                            ? ("not done" as const)
                            : ("done" as const);
                    }),
            }),
            haumea.tool({
                name: "incident_note",
                description: "Add a note to an incident's timeline.",
                parameters: haumea.args({
                    id: "string",
                    text: { type: "string", max: 2000 },
                }),
                // The system refused the note for an incident it does not have: nothing was written.
                changedNothing: ["IncidentNotFound"],
                run: ({ id, text }) =>
                    Effect.gen(function* () {
                        const call = yield* ToolCall;

                        yield* (yield* IncidentClient).note(id, call.id, text);

                        return `Noted on ${id}.`;
                    }),
            }),
        ],
        hooks: haumea.hooks({
            // A sev1 pages people: a person approves it first, whatever tier the Policy gives the tool.
            toolCall: ({ call }) =>
                call.tool === "incident_open" &&
                call.args["severity"] === "sev1"
                    ? Effect.fail(
                          new ConfirmationRequired({
                              reason: `Open a sev1: ${String(call.args["title"])}`,
                          })
                      )
                    : Effect.void,
        }),
        panels: [
            {
                id: "incidents",
                title: "Incidents opened by haumea",
                render: () =>
                    Effect.gen(function* () {
                        const entries = yield* (yield* opened).entries;

                        return [
                            {
                                kind: "table" as const,
                                columns: ["Incident", "Title"],
                                rows: entries.map(([id, title]) => [
                                    id,
                                    String(title),
                                ]),
                            },
                        ];
                    }),
            },
        ],
    });
}
