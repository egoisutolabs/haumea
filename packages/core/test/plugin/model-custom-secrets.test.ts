// Tests that a custom model's text and failure pass the redactor of its plugin, that its tool calls pass as they
// are, and its load-time check.
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { ModelResponse } from "../../src/plugins/models.ts";
import { configured } from "../support/plugin/redact.ts";
import { cross } from "../support/model-crossing.ts";

/** Ask the worker once, with a plugin whose `generate` gets the secret `acme` from its settings. */
const ask = (generate: (login: string) => ModelResponse, tool: string) =>
    cross({
        models: { apiKey: "main", worker: "plugin:rules", assessor: "a" },
        settings: { login: "env:GITHUB_LOGIN" },
        env: { GITHUB_LOGIN: "acme" },
        plugin: (h) =>
            h.configure({
                settings: h.Settings()(
                    "private",
                    h.Schema.Struct({ login: h.Schema.String })
                ),
                make: ({ login }) => ({
                    models: [
                        h.model({
                            name: "rules",
                            generate: () => Effect.sync(() => generate(login)),
                        }),
                    ],
                }),
            }),
        tools: [tool],
    });

describe("a custom plugin model and the plugin's secrets", () => {
    it("redacts a settings secret in the text, and leaves the tool call's arguments, keys and id", async () => {
        const { result } = await ask(
            (login) => ({
                text: `I am ${login}.`,
                toolCalls: [
                    {
                        id: `c-${login}`,
                        name: "comment",
                        arguments: {
                            repo: `${login}/widgets`,
                            [login]: [login],
                        },
                    },
                ],
            }),
            "comment"
        );

        if (result._tag !== "Success") throw new Error("The call failed.");
        expect(result.success.text).toBe("I am [redacted:env:GITHUB_LOGIN].");
        expect(result.success.toolCalls[0]).toMatchObject({
            id: "c-acme",
            name: "comment",
            params: { repo: "acme/widgets", acme: ["acme"] },
        });
    });

    it("calls a tool whose name holds a secret of the plugin", async () => {
        const { result } = await ask(
            () => ({
                toolCalls: [{ id: "c1", name: "deploy_acme", arguments: {} }],
            }),
            "deploy_acme"
        );

        if (result._tag !== "Success") throw new Error("The call failed.");
        expect(result.success.toolCalls[0]?.name).toBe("deploy_acme");
    });

    it("redacts a settings secret in the failure of the model", async () => {
        const { result } = await ask((login) => {
            throw new Error(`cannot reach ${login}`);
        }, "comment");

        if (result._tag !== "Failure") throw new Error("The call passed.");
        expect(result.failure.message).toContain('The plugin model "rules"');
        expect(result.failure.message).toContain(
            "cannot reach [redacted:env:GITHUB_LOGIN]"
        );
    });

    it("refuses an entry whose generate is no function at load", async () => {
        await expect(
            configured((h) =>
                h.plugin({
                    // SAFETY: a plugin in plain JavaScript can give anything; this entry is wrong on purpose.
                    models: [
                        h.model({
                            name: "rules",
                            generate: "later" as never,
                        }) as never,
                    ],
                })
            )
        ).rejects.toThrow(
            "`generate` of the model rules must be a function that returns an Effect."
        );
    });
});
