// `haumea doctor` asks each model role one time. A plugin's own model has no endpoint to ask, so its `generate`
// gets one request of one message: a model that fails is a problem with its own plain cause.
import { Effect } from "effect";
import { expect, it } from "vitest";
import type { ModelRequest } from "@haumea/core/plugins/models.ts";
import { checkModelEndpoints } from "../src/cli/doctor/serving.ts";
import { askModels } from "../src/model-check.ts";

const plain = () => (text: string) => text;

const checksOf = () => {
    const lines: Array<string> = [];

    return {
        lines,
        checks: {
            good: (text: string) => void lines.push(`ok ${text}`),
            bad: (text: string) => void lines.push(`bad ${text}`),
            note: (text: string) => void lines.push(`note ${text}`),
        },
    };
};

it("sends one request of one message through a plugin's own model, and says that it answers", async () => {
    const requests: Array<ModelRequest> = [];

    const model = {
        name: "echo",
        generate: (request: ModelRequest) => {
            requests.push(request);

            return Effect.succeed({ text: "ok" });
        },
    };

    const { lines, checks } = checksOf();

    await checkModelEndpoints(
        { worker: model, assessor: model },
        plain,
        checks
    );

    // Both roles run on the one model: it is asked one time.
    expect(requests).toHaveLength(1);
    expect(requests[0]?.messages).toEqual([
        { role: "user", text: "Answer with the one word: ok" },
    ]);
    expect(requests[0]?.tools).toEqual([]);
    expect(lines).toEqual(["ok the plugin's model echo answers"]);
});

it("reports the plain cause of a plugin's model that fails, with the secrets of the plugin replaced", async () => {
    const model = {
        name: "broken",
        generate: () =>
            Effect.sync(() => {
                throw new Error("the key sk-123 was refused by the provider");
            }),
    };

    const { lines, checks } = checksOf();

    await checkModelEndpoints(
        { worker: model, assessor: model },
        () => (text) => text.replaceAll("sk-123", "[redacted]"),
        checks
    );
    expect(lines).toEqual([
        "bad the plugin's model broken failed on one test message: the key [redacted] was refused by the provider. Check the plugin's settings and what its model calls.",
    ]);
});

it("reports a plugin's model that answers something that is no model answer", async () => {
    const answers = await askModels(
        {
            // SAFETY: a plugin author's mistake: `generate` answers a text, not `{ text }`.
            worker: {
                name: "wrong",
                generate: () => Effect.succeed("ok" as never),
            },
            assessor: {
                name: "fine",
                generate: () => Effect.succeed({ text: "ok" }),
            },
        },
        plain
    );

    expect(answers.map((answer) => [answer.roles, answer.problem])).toEqual([
        [
            ["worker"],
            "the plugin's model wrong answered one test message with a value that is no model answer. Its `generate` must answer `{ text, toolCalls, usage }`.",
        ],
        [["assessor"], undefined],
    ]);
});
