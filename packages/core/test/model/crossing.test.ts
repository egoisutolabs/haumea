// Tests the one rule of the model crossing: the host never rewrites a model's tool-call arguments, argument keys,
// ids or tool names, and never refuses a model call because of what a tool name contains. Only the free text and
// the failures are redacted, for the secrets that the config read from `env:` for the answering model.
import { describe, expect, it } from "vitest";
import { requestBody } from "../plugin/model-support.ts";
import { calling, cross } from "../support/model-crossing.ts";

const call = (result: Awaited<ReturnType<typeof cross>>["result"]) => {
    if (result._tag !== "Success") throw new Error(result.failure.message);

    return {
        text: result.success.text,
        calls: result.success.toolCalls.map(({ id, name, params }) => ({
            id,
            name,
            params,
        })),
    };
};

describe("the main endpoint", () => {
    it("leaves text and arguments alone when its key is a plain word of the config", async () => {
        const { result } = await cross({
            models: { apiKey: "none", worker: "w", assessor: "a" },
            tools: ["set_mode"],
            body: calling("none of them, nonetheless", [
                {
                    id: "c1",
                    name: "set_mode",
                    arguments: '{"mode":"none","note":"nonetheless"}',
                },
            ]),
        });

        expect(call(result)).toEqual({
            text: "none of them, nonetheless",
            calls: [
                {
                    id: "c1",
                    name: "set_mode",
                    params: { mode: "none", note: "nonetheless" },
                },
            ],
        });
    });

    it("redacts an env key in the text only: the id, the argument, its key and the tool name stay", async () => {
        const { result, seen } = await cross({
            models: { apiKey: "env:MODEL_KEY", worker: "w", assessor: "a" },
            env: { MODEL_KEY: "local" },
            tools: ["local_files"],
            body: calling("I am local.", [
                {
                    id: "call-local",
                    name: "local_files",
                    arguments: '{"local":"k","path":"/usr/local/bin"}',
                },
            ]),
        });

        expect(requestBody(seen[0])).toContain('"name":"local_files"');
        expect(call(result)).toEqual({
            text: "I am [redacted:env:MODEL_KEY].",
            calls: [
                {
                    id: "call-local",
                    name: "local_files",
                    params: { local: "k", path: "/usr/local/bin" },
                },
            ],
        });
    });

    it("redacts an env key in the failure of a refused request, also in its percent-encoded form", async () => {
        const { result } = await cross({
            models: { apiKey: "env:MODEL_KEY", worker: "w", assessor: "a" },
            env: { MODEL_KEY: "key+1234" },
            tools: [],
            status: 401,
            body: { error: { message: "no key+1234, no key%2B1234" } },
        });

        if (result._tag !== "Failure") throw new Error("The call passed.");
        expect(result.failure.message).toContain("[redacted:env:MODEL_KEY]");
        expect(JSON.stringify(result.failure)).not.toMatch(/key(\+|%2B)1234/);
    });
});
