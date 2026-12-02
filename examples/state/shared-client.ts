// Share one remote session across tool calls and close it when serving stops. The client is a service of the
// plugin's Layer, opened once at start, and its finalizer closes the session at shutdown.
import type { Api } from "@haumea/core/plugin";
import { Context, Data, Effect, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";

class ClientError extends Data.TaggedError("ClientError")<{
    readonly message: string;
}> {}

/** The shared session: every tool of the plugin reads through it. */
export class StatusClient extends Context.Service<
    StatusClient,
    { readonly read: Effect.Effect<string, ClientError> }
>()("shared-client/StatusClient") {}

const failed = (message: string) => () => new ClientError({ message });

export const StatusClientLive = Layer.effect(
    StatusClient,
    Effect.gen(function* () {
        const http = (yield* HttpClient.HttpClient).pipe(
            HttpClient.filterStatusOk
        );

        // Open the session, and close this exact session when the plugin's scope closes.
        const url = yield* Effect.acquireRelease(
            http.post("https://client.example/sessions").pipe(
                Effect.flatMap((opened) => opened.text),
                Effect.map(
                    (session) =>
                        `https://client.example/sessions/${encodeURIComponent(session)}`
                ),
                Effect.mapError(failed("Could not open the client"))
            ),
            (session) => Effect.ignore(http.del(session))
        );

        return {
            // The host interrupts a read when it cancels the call: no signal is passed.
            read: http.get(url).pipe(
                Effect.flatMap(HttpClientResponse.filterStatusOk),
                Effect.flatMap((response) => response.text),
                Effect.mapError(failed("Client read failed"))
            ),
        };
    })
);

export default function sharedClient(haumea: Api) {
    return haumea.plugin({
        name: "shared-client",
        api: 1,
        layer: StatusClientLive,
        tools: [
            haumea.tool({
                name: "shared_status",
                description: "Read status through the shared client.",
                parameters: Schema.Struct({}),
                readOnly: true,
                run: () =>
                    Effect.flatMap(StatusClient, (client) => client.read),
            }),
        ],
    });
}
