// Owns the fake model service; records real client requests without network access.
import { Effect } from "effect";
import {
    HttpClient,
    HttpClientResponse,
    type HttpClientRequest,
} from "effect/http";

/** Return a recording client and a completion that may include escaped tool arguments. */
export const modelHttp = (options: { text?: string; encoded?: string }) => {
    const seen: Array<HttpClientRequest.HttpClientRequest> = [];
    const plain = { role: "assistant", content: options.text ?? "Ready." };

    const message =
        options.encoded === undefined
            ? plain
            : {
                  ...plain,
                  tool_calls: [
                      {
                          id: "lookup",
                          type: "function",
                          function: {
                              name: "lookup",
                              arguments: options.encoded,
                          },
                      },
                  ],
              };

    const client = HttpClient.make((request) => {
        seen.push(request);

        return Effect.succeed(
            HttpClientResponse.fromWeb(
                request,
                new Response(
                    JSON.stringify({
                        id: "completion-1",
                        object: "chat.completion",
                        created: 1,
                        model: "example-model",
                        choices: [
                            {
                                index: 0,
                                finish_reason: options.encoded
                                    ? "tool_calls"
                                    : "stop",
                                message,
                            },
                        ],
                        usage: {
                            prompt_tokens: 2,
                            completion_tokens: 1,
                            total_tokens: 3,
                        },
                    }),
                    { headers: { "content-type": "application/json" } }
                )
            )
        );
    });

    return { seen, client };
};
