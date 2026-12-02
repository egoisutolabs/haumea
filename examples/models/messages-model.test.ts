// The adapter example: the plugin's model is asked as the host asks it, against a stubbed `fetch` that answers a
// recorded body of the wire format. No network is used.
import { askModel, loadPlugin, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

const load = () =>
    run(
        loadPlugin(new URL("./messages-model.mjs", import.meta.url), {
            settings: {
                "messages-model": {
                    url: "https://llm.example",
                    apiKey: "key-1234",
                    model: "example-model",
                    version: "2026-10-21",
                },
            },
            secrets: { LLM_KEY: "key-1234" },
        })
    );

const tool = {
    name: "rota_on_call",
    description: "Who is on call for a team.",
    parameters: {
        type: "object",
        properties: { team: { type: "string" } },
        required: ["team"],
    },
};

const question = {
    messages: [{ role: "user" as const, text: "Who is on call?" }],
    tools: [tool],
};

it("sends the request in the wire format and reads text, a tool call and the usage", async () => {
    const sent: Array<{ url: string; body: unknown; key: unknown }> = [];

    vi.stubGlobal(
        "fetch",
        async (
            url: string,
            init: { body: string; headers: Record<string, string> }
        ) => {
            sent.push({
                url,
                body: JSON.parse(init.body),
                key: init.headers["x-api-key"],
            });

            return new Response(
                JSON.stringify({
                    type: "message",
                    role: "assistant",
                    content: [
                        { type: "text", text: "Let me look." },
                        {
                            type: "tool_use",
                            id: "toolu_01",
                            name: "rota_on_call",
                            input: { team: "payments" },
                        },
                    ],
                    stop_reason: "tool_use",
                    usage: { input_tokens: 12, output_tokens: 7 },
                })
            );
        }
    );

    expect(await run(askModel(await load(), "messages", question))).toEqual({
        text: "Let me look.",
        toolCalls: [
            {
                id: "toolu_01",
                name: "rota_on_call",
                arguments: { team: "payments" },
            },
        ],
        usage: { inputTokens: 12, outputTokens: 7 },
    });
    expect(sent).toEqual([
        {
            url: "https://llm.example/v1/messages",
            key: "key-1234",
            body: {
                model: "example-model",
                max_tokens: 16000,
                messages: [{ role: "user", content: "Who is on call?" }],
                tools: [
                    {
                        name: tool.name,
                        description: tool.description,
                        input_schema: tool.parameters,
                    },
                ],
            },
        },
    ]);
});

it("tells the endpoint's own error in one sentence, with the key replaced", async () => {
    vi.stubGlobal(
        "fetch",
        async () =>
            new Response(
                JSON.stringify({
                    type: "error",
                    error: {
                        type: "authentication_error",
                        message: "invalid x-api-key key-1234",
                    },
                }),
                { status: 401 }
            )
    );

    await expect(
        run(askModel(await load(), "messages", question))
    ).rejects.toThrow(
        "The model messages of the plugin messages-model failed: The endpoint answered 401: authentication_error: invalid x-api-key [redacted:env:LLM_KEY]."
    );
});
