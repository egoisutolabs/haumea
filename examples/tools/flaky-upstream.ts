// Read from a service that often fails for a moment: try again inside one deadline, and report honestly. The
// retries are a Schedule, and time is the host's Clock, so a test moves it.
import type { Api } from "@haumea/core/plugin";
import { Data, Effect, Schedule, Schema } from "effect";
import { HttpClient } from "effect/http";

/** The inventory gave no record. `final` is true for an answer that no later try can change. */
class InventoryFailed extends Data.TaggedError("InventoryFailed")<{
    readonly message: string;
    readonly final: boolean;
}> {}

export default function flakyUpstream(haumea: Api) {
    return haumea.plugin({
        name: "flaky-upstream",
        tools: [
            haumea.tool({
                name: "inventory_read",
                description: "Read the inventory record of one host.",
                parameters: Schema.Struct({ host: Schema.String }),
                readOnly: true,
                // One deadline for all tries. After it the host interrupts the fiber and answers for the tool.
                timeoutSeconds: 10,
                run: ({ host }) =>
                    Effect.gen(function* () {
                        const http = yield* HttpClient.HttpClient;

                        const response = yield* http
                            .get(
                                `https://inventory.example/hosts/${encodeURIComponent(host)}`
                            )
                            .pipe(
                                Effect.mapError(
                                    () =>
                                        new InventoryFailed({
                                            message:
                                                "The inventory did not answer (network).",
                                            final: false,
                                        })
                                )
                            );

                        if (response.status < 400) return yield* response.text;

                        // A 4xx answer is final. A 5xx answer or a network failure is worth another try.
                        return yield* new InventoryFailed({
                            message:
                                response.status === 404
                                    ? `No host ${host}.`
                                    : `The inventory did not answer (${response.status}).`,
                            final: response.status < 500,
                        });
                    }).pipe(
                        // Two more tries, after 250 and 500 milliseconds. A read changed nothing, so the
                        // failure that remains is an error result: the agent may simply try again.
                        Effect.retry({
                            schedule: Schedule.exponential("250 millis"),
                            times: 2,
                            // A body that broke off is a failure of the HTTP client: it is worth another try too.
                            while: (failure) =>
                                !(failure instanceof InventoryFailed) ||
                                !failure.final,
                        })
                    ),
            }),
        ],
    });
}
