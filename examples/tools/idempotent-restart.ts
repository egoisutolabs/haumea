// Restart a service at most once for one call, also when haumea stops between the request and its answer. The
// call is a service, the request goes through the host's HTTP client (traced, and interrupted at the deadline),
// and the unclear outcome is a typed error.
import { type Api, ToolCall } from "@haumea/core/plugin";
import { Data, Effect, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

const api = "https://ops.example/restarts";

/** The request left this process, and its answer does not prove that nothing restarted. */
class RestartUnclear extends Data.TaggedError("RestartUnclear")<{
    readonly message: string;
}> {}

const unclear = () =>
    new RestartUnclear({ message: "The restart's outcome is unclear." });

export default function idempotentRestart(haumea: Api) {
    return haumea.plugin({
        name: "idempotent-restart",
        tools: [
            haumea.tool({
                name: "service_restart",
                description: "Restart one service of the team.",
                parameters: Schema.Struct({ service: Schema.String }),
                timeoutSeconds: 30,
                // No `changedNothing`: this tool writes, and none of its failures proves that nothing
                // restarted. The host records each as an unknown outcome, for `reconcile` and a person.
                run: ({ service }) =>
                    Effect.gen(function* () {
                        const call = yield* ToolCall;
                        const http = yield* HttpClient.HttpClient;

                        // The call id is the key. The provider stores it with the restart and runs it once.
                        const response = yield* http
                            .execute(
                                HttpClientRequest.post(api).pipe(
                                    HttpClientRequest.setHeader(
                                        "idempotency-key",
                                        call.id
                                    ),
                                    HttpClientRequest.bodyJsonUnsafe({
                                        service,
                                    })
                                )
                            )
                            .pipe(Effect.mapError(unclear));

                        if (response.status >= 400) return yield* unclear();

                        return `${service} restarted`;
                    }),
                // After a restart of haumea, the host asks this instead of running the write again.
                reconcile: () =>
                    Effect.gen(function* () {
                        const call = yield* ToolCall;
                        const http = yield* HttpClient.HttpClient;

                        const response = yield* http.get(
                            `${api}/${encodeURIComponent(call.id)}`
                        );

                        if (response.status < 400) return "done" as const;

                        // Only the provider's clear "no such key" proves that nothing happened. Any other
                        // answer, and a failure of this Effect, leaves the outcome unknown.
                        return response.status === 404
                            ? ("not done" as const)
                            : undefined;
                    }),
            }),
        ],
    });
}
