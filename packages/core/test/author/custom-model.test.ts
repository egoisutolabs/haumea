// A custom model can be debugged and tested: its failure is logged with the plugin's and the model's name and
// told on the health board with a short cause, `askModel` calls it as the host does, a probe says in one
// sentence whether a role's model answers, and the anthropic-messages adapter is checked against recorded JSON.
import { Effect, Layer, Logger } from "effect";
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { HealthBoard } from "../../src/core/health.ts";
import { modelEndpoints } from "../../src/llm/endpoints.ts";
import { probeModels } from "../../src/llm/probe.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import { Llm } from "../../src/llm.ts";
import {
    anthropicMessagesAnswer,
    anthropicMessagesBody,
} from "../../src/plugin.ts";
import { askModel, loadPlugin, type Plugin, run } from "../../src/testing.ts";

const fixtures = JSON.parse(
    readFileSync(
        new URL("./fixtures/anthropic-messages.json", import.meta.url),
        "utf8"
    )
);

afterEach(() => vi.unstubAllGlobals());

const failing: Plugin = (haumea) =>
    haumea.plugin({
        name: "private-llm",
        models: [
            haumea.model({
                name: "broken",
                generate: () =>
                    Effect.sync(() => {
                        throw new Error(
                            "connect ECONNREFUSED 127.0.0.1:1 with key s3cret-value"
                        );
                    }),
            }),
            haumea.model({
                name: "echo",
                generate: ({ messages, system }) =>
                    Effect.sync(() => ({
                        text: `${system}|${messages.length}`,
                        usage: { inputTokens: 3, outputTokens: 1 },
                    })),
            }),
            // SAFETY: a plain JavaScript model can answer anything.
            haumea.model({
                name: "odd",
                generate: () => Effect.sync(() => ({ answer: "hi" }) as never),
            }),
        ],
    });

const load = () =>
    run(loadPlugin(failing, { secrets: { LLM_KEY: "s3cret-value" } }));

/** Run both roles on the plugin's `broken` model, with a health board and the log lines collected. */
const withBrokenWorker = async () => {
    const plugin = await load();
    const lines: Array<{ message: unknown; level: string }> = [];

    const logger = Logger.make<unknown, void>(({ message, logLevel }) => {
        lines.push({ message, level: logLevel });
    });

    const layer = Llm.endpoints(
        modelEndpoints(
            {
                url: "https://main.example/v1",
                apiKey: "k",
                worker: "plugin:broken",
                assessor: "plugin:echo",
            },
            [plugin]
        ),
        undefined,
        () => (text) =>
            text.replaceAll("s3cret-value", "[redacted:env:LLM_KEY]")
    ).pipe(
        Layer.provideMerge(ModelUsage.layer),
        Layer.provideMerge(HealthBoard.layer),
        Layer.provideMerge(Logger.layer([logger]))
    );

    return Effect.runPromise(
        Effect.gen(function* () {
            const llm = yield* Llm;
            const probes = yield* probeModels(llm);
            const board = yield* (yield* HealthBoard).all;

            return { probes, board, lines };
        }).pipe(Effect.provide(layer), Effect.scoped)
    );
};

it("logs the redacted cause of a failed generate at warning level, with the plugin and the model", async () => {
    const { lines } = await withBrokenWorker();

    const logged = lines.find((line) =>
        JSON.stringify(line.message).includes("a plugin's model failed")
    );

    expect(logged?.level).toBe("Warn");
    expect(JSON.stringify(logged?.message)).toContain('"plugin":"private-llm"');
    expect(JSON.stringify(logged?.message)).toContain('"model":"broken"');
    expect(JSON.stringify(logged?.message)).toContain(
        "connect ECONNREFUSED 127.0.0.1:1 with key [redacted:env:LLM_KEY]"
    );
    expect(JSON.stringify(lines)).not.toContain("s3cret-value");
});

it("probes each role with one request: ok, or the plain sentence with the short cause", async () => {
    const { probes, board } = await withBrokenWorker();

    expect(probes.assessor).toEqual({ ok: true });
    expect(probes.worker).toEqual({
        ok: false,
        problem:
            "The model broken of the plugin private-llm failed: connect ECONNREFUSED 127.0.0.1:1 with key [redacted:env:LLM_KEY]. The cause is in the plugin: fix its `generate` or the endpoint it calls. haumea's log has the same cause under \"a plugin's model failed\".",
    });

    // The health entry of the role has the same short cause.
    expect(JSON.stringify(board)).toContain(
        "The model broken of the plugin private-llm failed: connect ECONNREFUSED 127.0.0.1:1 with key [redacted:env:LLM_KEY]."
    );
    expect(JSON.stringify(board)).not.toContain("endpoint's own log");
});

it("asks a plugin's model as the host does: the plain request in, the checked answer out", async () => {
    const plugin = await load();

    expect(
        await run(
            askModel(plugin, "echo", {
                system: "Be brief.",
                messages: [{ role: "user", text: "hello" }],
            })
        )
    ).toEqual({
        text: "Be brief.|1",
        toolCalls: [],
        usage: { inputTokens: 3, outputTokens: 1 },
    });

    await expect(
        run(askModel(plugin, "absent", { messages: [] }))
    ).rejects.toThrow("Plugin private-llm has no model absent.");
    await expect(
        run(
            askModel(plugin, "broken", {
                messages: [{ role: "user", text: "hello" }],
            })
        )
    ).rejects.toThrow(
        "The model broken of the plugin private-llm failed: connect ECONNREFUSED 127.0.0.1:1 with key [redacted:env:LLM_KEY]."
    );
    await expect(
        run(
            askModel(plugin, "odd", {
                messages: [{ role: "user", text: "hello" }],
            })
        )
    ).rejects.toThrow(
        "`generate` must answer { text?, toolCalls?: [{ id, name, arguments }], usage? }"
    );
});

const adapted: Plugin = (haumea) =>
    haumea.plugin({
        name: "claude",
        models: [
            haumea.model({
                name: "claude",
                generate: haumea.adapters.anthropicMessages({
                    url: "https://llm.example/",
                    apiKey: "key-1234",
                    model: "example-model",
                    // The adapter has no version of its own: the author names the one the endpoint documents.
                    version: "2026-10-21",
                }),
            }),
        ],
    });

const request = {
    system: "You maintain services.",
    messages: [
        { role: "user" as const, text: "Who is on call for payments?" },
        {
            role: "assistant" as const,
            text: "Let me look.",
            toolCalls: [
                {
                    id: "toolu_01",
                    name: "rota_on_call",
                    arguments: { team: "payments" },
                },
            ],
        },
        {
            role: "tool" as const,
            results: [
                {
                    id: "toolu_01",
                    name: "rota_on_call",
                    text: "payments: Alice",
                    isError: false,
                },
            ],
        },
    ],
    tools: [
        {
            name: "rota_on_call",
            description: "Who is on call for a team.",
            parameters: {
                type: "object",
                properties: { team: { type: "string" } },
                required: ["team"],
            },
        },
    ],
};

it("writes the request body of the anthropic-messages format as the recorded one", () => {
    expect(anthropicMessagesBody({ model: "example-model" }, request)).toEqual(
        fixtures.request
    );
});

it("reads recorded answers of the format: text, a tool call, a refusal", () => {
    expect(anthropicMessagesAnswer(fixtures.textResponse)).toEqual({
        text: "Alice is on call for payments.",
        usage: { inputTokens: 42, outputTokens: 9 },
    });
    expect(anthropicMessagesAnswer(fixtures.toolResponse)).toEqual({
        text: "Let me look.",
        toolCalls: [
            {
                id: "toolu_01",
                name: "rota_on_call",
                arguments: { team: "payments" },
            },
        ],
        usage: { inputTokens: 30, outputTokens: 18 },
    });
    expect(() => anthropicMessagesAnswer(fixtures.refusal)).toThrow(
        "The model declined the request"
    );
    expect(() => anthropicMessagesAnswer({})).toThrow("has no `content` list");
});

it("sends one POST with the key and the version, and tells the endpoint's own error", async () => {
    const seen: Array<{ url: string; init: RequestInit }> = [];

    let answer = new Response(JSON.stringify(fixtures.toolResponse), {
        status: 200,
    });

    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        seen.push({ url, init });

        return answer;
    });

    const plugin = await run(loadPlugin(adapted));

    expect(await run(askModel(plugin, "claude", request))).toMatchObject({
        text: "Let me look.",
        toolCalls: [
            {
                id: "toolu_01",
                name: "rota_on_call",
                arguments: { team: "payments" },
            },
        ],
    });
    expect(seen[0]?.url).toBe("https://llm.example/v1/messages");
    expect(seen[0]?.init.headers).toMatchObject({
        "x-api-key": "key-1234",
        "anthropic-version": "2026-10-21",
        "content-type": "application/json",
    });
    expect(JSON.parse(String(seen[0]?.init.body))).toEqual(fixtures.request);

    answer = new Response(JSON.stringify(fixtures.error), { status: 401 });

    await expect(run(askModel(plugin, "claude", request))).rejects.toThrow(
        "The model claude of the plugin claude failed: The endpoint answered 401: authentication_error: invalid x-api-key."
    );
});

it("refuses an adapter without its address, key or model at load", async () => {
    await expect(
        run(
            loadPlugin((haumea) =>
                haumea.plugin({
                    // SAFETY: a plain JavaScript plugin can leave a field out.
                    models: [
                        haumea.model({
                            name: "claude",
                            generate: haumea.adapters.anthropicMessages({
                                url: "https://x",
                            } as never),
                        }),
                    ],
                })
            )
        )
    ).rejects.toThrow(
        "haumea.adapters.anthropicMessages needs the text `apiKey`"
    );
});

it("has no host and no version of the format built in: both are the author's, and a missing version is told at load", async () => {
    await expect(
        run(
            loadPlugin((haumea) =>
                haumea.plugin({
                    models: [
                        haumea.model({
                            name: "claude",
                            // SAFETY: a plain JavaScript plugin can leave a field out.
                            generate: haumea.adapters.anthropicMessages({
                                url: "https://llm.example",
                                apiKey: "k",
                                model: "m",
                            } as never),
                        }),
                    ],
                })
            )
        )
    ).rejects.toThrow(
        "haumea.adapters.anthropicMessages needs the text `version`. It takes { url, apiKey, model, version }, and maxTokens and headers when needed."
    );

    const seen: Array<{ url: string; version: unknown }> = [];

    vi.stubGlobal(
        "fetch",
        async (url: string, init: { headers: Record<string, string> }) => {
            seen.push({ url, version: init.headers["anthropic-version"] });

            return new Response(JSON.stringify(fixtures.textResponse));
        }
    );

    const plugin = await run(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "gateway",
                models: [
                    haumea.model({
                        name: "gateway",
                        generate: haumea.adapters.anthropicMessages({
                            url: "https://gateway.internal:8443/llm/",
                            apiKey: "k",
                            model: "m",
                            version: "2031-01-01",
                        }),
                    }),
                ],
            })
        )
    );

    await run(askModel(plugin, "gateway", request));

    // The request goes to the author's address with the author's version, and to no other host.
    expect(seen).toEqual([
        {
            url: "https://gateway.internal:8443/llm/v1/messages",
            version: "2031-01-01",
        },
    ]);
});
