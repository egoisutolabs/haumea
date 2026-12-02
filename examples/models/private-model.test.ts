// Owns config selection, missing-name and response-redaction checks for the model example.
import { expect, it } from "vitest";
import { modelExample, sentBody } from "./model-host.ts";

it("selects the plugin worker through config and keeps the assessor on the main endpoint", async () => {
    const { seen } = await modelExample();
    expect(seen.map((request) => request.url)).toEqual([
        "https://models.example/v1/chat/completions",
        "https://main.example/v1/chat/completions",
    ]);
    expect(seen[0]?.headers["authorization"]).toBe("Bearer key+1234");
    expect(seen[1]?.headers["authorization"]).toBe("Bearer main-test-key");
    expect(sentBody(seen[0])).toContain('"model":"team-model"');
    expect(sentBody(seen[0])).not.toContain("key+1234");
    expect(sentBody(seen[1])).toContain('"model":"assessor-model"');
});

it("lets assessment.model select the named endpoint too", async () => {
    const { seen } = await modelExample({ assessment: "plugin:private" });
    expect(seen[1]?.url).toBe("https://models.example/v1/chat/completions");
});

it("refuses a missing selected name before a model request", async () => {
    await expect(modelExample({ worker: "plugin:missing" })).rejects.toThrow(
        "Available plugin models: private"
    );
});

it("removes an endpoint's own key from its response text, and leaves the tool arguments as the model gave them", async () => {
    const { answers } = await modelExample({
        text: "Echo key+1234",
        encoded: '{"token":"\\u006bey+1234"}',
    });

    expect(answers[0]?.text).toBe("Echo [redacted:env:MODEL_KEY]");
    // The assessor ran on the main endpoint, which never got this key: its answer is left as the model gave it.
    expect(answers[1]?.text).toBe("Echo key+1234");
    const call = answers[0]?.content.find((part) => part.type === "tool-call");
    expect(call).toMatchObject({
        type: "tool-call",
        id: "lookup",
        name: "lookup",
        // The host never rewrites what a model puts in a tool call.
        params: { token: "key+1234" },
    });
});
