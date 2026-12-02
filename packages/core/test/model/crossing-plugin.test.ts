// Tests the model crossing for an endpoint of a plugin: a plain header value is no secret, and an `env:` value
// that the plugin sends to its endpoint is redacted in the text only. Tool calls pass as the model gave them.
import { describe, expect, it } from "vitest";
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

describe("an endpoint of a plugin", () => {
    const endpoint = (headers: Readonly<Record<string, string>>) =>
        ({
            name: "private",
            url: "https://private.example/v1",
            model: "m",
            headers,
        }) as const;

    it("leaves arguments alone and calls a tool named like a plain header value", async () => {
        const { result } = await cross({
            models: { apiKey: "main", worker: "plugin:private", assessor: "a" },
            plugin: (h) =>
                h.plugin({
                    models: [
                        endpoint({
                            "x-org": "acme",
                            "api-version": "2024-10-21",
                        }),
                    ],
                }),
            tools: ["acme_comment"],
            body: calling("acme, 2024-10-21", [
                {
                    id: "c1",
                    name: "acme_comment",
                    arguments: '{"repo":"acme/widgets"}',
                },
            ]),
        });

        expect(call(result)).toEqual({
            text: "acme, 2024-10-21",
            calls: [
                {
                    id: "c1",
                    name: "acme_comment",
                    params: { repo: "acme/widgets" },
                },
            ],
        });
    });

    it("redacts in its text the env value that it sends in a header, and no other secret of its plugin", async () => {
        const { result } = await cross({
            models: {
                apiKey: "env:MAIN",
                worker: "plugin:private",
                assessor: "a",
            },
            settings: { key: "env:PRIVATE_KEY", team: "env:TEAM" },
            env: {
                MAIN: "main-key-1",
                PRIVATE_KEY: "pk-1234",
                TEAM: "payments",
            },
            plugin: (h) =>
                h.configure({
                    settings: h.Settings()(
                        "private",
                        h.Schema.Struct({
                            key: h.Schema.String,
                            team: h.Schema.String,
                        })
                    ),
                    make: ({ key }) => ({
                        models: [endpoint({ authorization: `Bearer ${key}` })],
                    }),
                }),
            tools: ["page"],
            body: calling("pk-1234 main-key-1 payments", [
                { id: "c1", name: "page", arguments: '{"key":"pk-1234"}' },
            ]),
        });

        expect(call(result)).toEqual({
            text: "[redacted:env:PRIVATE_KEY] main-key-1 payments",
            calls: [{ id: "c1", name: "page", params: { key: "pk-1234" } }],
        });
    });
});
