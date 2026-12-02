// Tests doctor model reports and the names-only plugin inventory.
import { expect, it } from "vitest";
import { definePlugin } from "@haumea/core/plugins/contribution.ts";
import { loadedPlugin } from "@haumea/core/plugins/loaded.ts";
import type { HaumeaConfigValue } from "@haumea/core/app/config/schema.ts";
import { checkModels } from "../src/cli/doctor.ts";

const config: HaumeaConfigValue = {
    models: {
        url: "https://main.example/v1?token=hidden-query",
        apiKey: "hidden-key",
        worker: "worker-id",
        assessor: "unused",
    },
    assessment: { model: "plugin:private" },
    sources: {},
    policy: { mode: "observe", tools: [], rules: [], sources: {} },
};

const plugin = loadedPlugin(
    "private",
    definePlugin({
        models: [
            {
                name: "private",
                url: "https://private.example:8443/secret/path",
                apiKey: "hidden-key",
                headers: { authorization: "hidden-header" },
                model: "private-model",
            },
        ],
    })
);

it("shows each role's whole address without query, model id or credentials, and no tick for what was not asked", () => {
    const lines: Array<string> = [];

    const checks = {
        // A tick is for what was checked: the address of a role is a fact of the config.
        good: (text: string) => {
            throw new Error(`a tick for ${text}`);
        },
        bad: (text: string) => {
            throw new Error(text);
        },
        note: () => {},
        fact: (text: string) => void lines.push(text),
    };

    checkModels(config, [plugin], checks);
    expect(lines).toEqual([
        "model worker: https://main.example/v1, not asked (offline)",
        "model assessor: https://private.example:8443/secret/path, not asked (offline)",
    ]);

    lines.length = 0;
    // With the network the endpoint is asked afterwards, and its answer has its own line.
    checkModels(config, [plugin], checks, true);
    expect(lines).toEqual([
        "model worker: https://main.example/v1",
        "model assessor: https://private.example:8443/secret/path",
    ]);
    expect(lines.join("\n")).not.toMatch(
        /hidden-query|hidden-key|hidden-header|worker-id|private-model/
    );
});

it("hides a piece of the path that looks like a token, and keeps the pieces a person reads", () => {
    const lines: Array<string> = [];

    checkModels(
        {
            ...config,
            models: {
                ...config.models,
                // A token written into the path as plain text: no `env:` reference, so no redactor knows it.
                url: "https://gateway.example/accounts/9f8a7c6b5d4e3f2a1b0c9d8e7f6a5b4c/openai-compatible-endpoint/v1",
                assessor: "a",
            },
            assessment: {},
        },
        [],
        {
            good: () => {},
            bad: (text) => void lines.push(text),
            note: () => {},
            fact: (text) => void lines.push(text),
        },
        true
    );

    expect(lines).toEqual([
        "model worker: https://gateway.example/accounts/[hidden: 32 characters]/openai-compatible-endpoint/v1",
        "model assessor: https://gateway.example/accounts/[hidden: 32 characters]/openai-compatible-endpoint/v1",
    ]);
});

it("reports a missing model with the names plugins give", () => {
    const problems: Array<string> = [];
    checkModels(
        { ...config, assessment: { model: "plugin:absent" } },
        [plugin],
        {
            good: () => {},
            note: () => {},
            bad: (text) => void problems.push(text),
        }
    );
    expect(problems.join(" ")).toContain("Available plugin models: private");
});
