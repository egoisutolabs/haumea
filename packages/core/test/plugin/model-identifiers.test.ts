// Owns the rule that a model's identifiers pass as they are, also when they hold the endpoint's key, so a call
// and its result pair in the next turn. Also owns the redaction of a refused request's body.
import { Effect, Layer, Schema } from "effect";
import { Prompt, Tool, Toolkit } from "effect/ai";
import { expect, it } from "vitest";
import { toolResults } from "../../src/agent/loop.ts";
import { textOutput } from "../../src/agent/tool.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { redactFailureBody } from "../../src/llm/redact.ts";
import { pluginRedactor } from "../../src/plugins/redact.ts";
import {
    completion,
    handedKeys,
    requestBody,
    transport,
} from "./model-support.ts";

const secret = "abc12";
const redact = pluginRedactor([{ name: "TOKEN", value: secret }]);

it("redacts every text of a refused body, and a body that is no JSON as one text", () => {
    const body = { error: { message: `no ${secret}`, param: null, code: 401 } };
    const clean = redactFailureBody(JSON.stringify(body), redact);

    expect(JSON.parse(clean)).toEqual({
        error: { message: "no [redacted:env:TOKEN]", param: null, code: 401 },
    });
    expect(redactFailureBody(String.raw`{"m":"\u0061bc12"}`, redact)).toBe(
        '{"m":"[redacted:env:TOKEN]"}'
    );
    expect(redactFailureBody(`<h1>${secret}</h1>`, redact)).toBe(
        "<h1>[redacted:env:TOKEN]</h1>"
    );
});

it("keeps call ids that hold the key exactly, through history and the next HTTP request, and redacts the text", async () => {
    const endpoint = {
        url: "https://example.test/v1",
        apiKey: secret,
        model: "answer",
    };

    const ids = [secret, `${secret}-2`, "public"];

    const http = transport((attempt) => ({
        status: 200,
        body:
            attempt > 1
                ? completion()
                : {
                      ...completion(),
                      id: `response-${secret}`,
                      model: `model-${secret}`,
                      choices: [
                          {
                              index: 0,
                              finish_reason: "tool_calls",
                              message: {
                                  role: "assistant",
                                  content: secret,
                                  tool_calls: ids.map((id) => ({
                                      id,
                                      type: "function",
                                      function: {
                                          name: "read",
                                          arguments: "{}",
                                      },
                                  })),
                              },
                          },
                      ],
                  },
    }));

    const toolkit = Toolkit.make(
        Tool.make("read", {
            parameters: Tool.EmptyParams,
            success: Schema.String,
        })
    );

    await Effect.runPromise(
        Effect.scoped(
            Effect.gen(function* () {
                const llm = yield* Llm;

                const answer = yield* llm.worker.generateText({
                    prompt: "ping",
                    toolkit,
                    disableToolCallResolution: true,
                });

                expect(answer.text).toBe("[redacted:env:TOKEN]");
                const calls = answer.toolCalls;
                expect(calls.map((call) => call.id)).toEqual(ids);

                const history = Prompt.make([
                    ...Prompt.fromResponseParts(answer.content).content,
                    toolResults(
                        calls.map((call) => ({ ...call, args: {} })),
                        calls.map(() => textOutput("done"))
                    ),
                ]);

                yield* llm.worker.generateText({
                    prompt: history,
                    toolkit,
                    disableToolCallResolution: true,
                });
                const sent = requestBody(http.seen[1]);

                for (const call of calls)
                    expect(sent).toContain(`"tool_call_id":"${call.id}"`);
            }).pipe(
                Effect.provide(
                    Llm.endpoints(
                        { worker: endpoint, assessor: endpoint },
                        http.layer,
                        handedKeys({ TOKEN: secret })
                    ).pipe(Layer.provide(ModelUsage.layer))
                )
            )
        )
    );
});
