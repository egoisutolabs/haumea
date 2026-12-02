// Read a configured endpoint with a secret resolved by the host. The settings are a typed service that every
// part reads.
import { type Api, Settings } from "@haumea/core/plugin";
import { Data, Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

/** In pluginSettings, use token: "env:STATUS_TOKEN". The name is the plugin's, and the key of its entry. */
export class StatusSettings extends Settings<StatusSettings>()(
    "configured-status",
    Schema.Struct({ endpoint: Schema.String, token: Schema.String })
) {}

class StatusFailed extends Data.TaggedError("StatusFailed")<{
    readonly message: string;
}> {}

export default function configuredStatus(haumea: Api) {
    return haumea.configure({
        settings: StatusSettings,
        tools: [
            haumea.tool({
                name: "configured_status",
                description: "Read the configured service status.",
                parameters: Schema.Struct({}),
                readOnly: true,
                run: () =>
                    Effect.gen(function* () {
                        const { endpoint, token } = yield* StatusSettings;
                        const http = yield* HttpClient.HttpClient;

                        const response = yield* http.execute(
                            HttpClientRequest.get(endpoint).pipe(
                                HttpClientRequest.bearerToken(token)
                            )
                        );

                        // A read changed nothing: a declared failure is an error result the agent reads.
                        if (response.status >= 400)
                            return yield* new StatusFailed({
                                message: `Status request failed: ${response.status}`,
                            });

                        return yield* response.text;
                    }),
            }),
        ],
    });
}
