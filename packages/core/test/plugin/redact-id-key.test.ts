// Owns the alias of a plugin name that holds a secret (no plain hash of the secret), and the rule that a model's
// tool-call id is never renamed, so a stored transcript still pairs after a restart.
import { createHash } from "node:crypto";
import { Effect, Layer, Schema } from "effect";
import { Prompt, Tool, Toolkit } from "effect/ai";
import { expect, it, vi } from "vitest";
import { completion, requestBody, transport } from "./model-support.ts";

const secret = "abc12";

const toolkit = Toolkit.make(
    Tool.make("read", { parameters: Tool.EmptyParams, success: Schema.String })
);

const calling = {
    ...completion(),
    choices: [
        {
            index: 0,
            finish_reason: "tool_calls",
            message: {
                role: "assistant",
                content: null,
                tool_calls: [
                    {
                        id: secret,
                        type: "function",
                        function: { name: "read", arguments: "{}" },
                    },
                ],
            },
        },
    ],
};

/** One process: a new copy of every module. The endpoint's key is the id that the model gives its call. */
const started = async (reply: () => object) => {
    vi.resetModules();
    const { Llm } = await import("../../src/llm.ts");
    const { ModelUsage } = await import("../../src/llm/usage.ts");
    const { pluginRedactor } = await import("../../src/plugins/redact.ts");
    const rows = await import("../../src/store/sqlite/journal.ts");
    const messages = await import("../../src/agent/loop.ts");
    const { textOutput } = await import("../../src/agent/tool.ts");
    const http = transport(() => ({ status: 200, body: reply() }));

    const endpoint = {
        url: "https://m.example/v1",
        apiKey: secret,
        model: "m",
    };

    const ask = (prompt: Prompt.RawInput) =>
        Effect.runPromise(
            Effect.gen(function* () {
                const llm = yield* Llm;

                return yield* llm.worker.generateText({
                    prompt,
                    toolkit,
                    disableToolCallResolution: true,
                });
            }).pipe(
                Effect.provide(
                    Llm.endpoints(
                        { worker: endpoint, assessor: endpoint },
                        http.layer,
                        () => pluginRedactor([{ name: "KEY", value: secret }])
                    ).pipe(Layer.provide(ModelUsage.layer))
                )
            )
        );

    return { ask, http, textOutput, ...rows, ...messages };
};

it("gives a name that holds a secret an alias that is not a hash of the secret, the same while the process runs", async () => {
    vi.resetModules();
    const { redactId } = await import("../../src/plugins/redact.ts");
    const { pluginRedactor } = await import("../../src/plugins/redact.ts");
    const redact = pluginRedactor([{ name: "TOKEN", value: secret }]);
    const first = redactId(secret, redact);
    const hash = createHash("sha256").update(secret).digest("hex");

    expect(first).toMatch(/^redacted-[a-f0-9]{20}$/);
    expect(first).not.toContain(hash.slice(0, 20));
    expect(redactId(secret, redact)).toBe(first);
    expect(redactId("public", redact)).toBe("public");
});

it("pairs a call with its result in a transcript that was written before a restart, by the model's own id", async () => {
    const before = await started(() => calling);
    const answer = await before.ask("ping");
    const calls = answer.toolCalls.map((call) => ({ ...call, args: {} }));

    expect(calls[0]!.id).toBe(secret);

    const stored = Schema.encodeSync(before.MessagesJson)([
        ...Prompt.fromResponseParts(answer.content).content,
        before.toolResults(calls, [before.textOutput("done")]),
    ]);

    const after = await started(() => completion());
    const history = Schema.decodeSync(after.MessagesJson)(stored);

    expect(after.unansweredCalls(history)).toEqual([]);
    await after.ask(Prompt.make(history));
    const sent = requestBody(after.http.seen[0]);

    expect(sent).toContain(`"id":"${secret}"`);
    expect(sent).toContain(`"tool_call_id":"${secret}"`);

    // A new process names the same id the same way: the host never renames a model's id.
    const again = await started(() => calling);

    expect((await again.ask("ping")).toolCalls[0]!.id).toBe(secret);
});
