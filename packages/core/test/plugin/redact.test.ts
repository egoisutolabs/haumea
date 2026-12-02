// Owns regression tests for secrets in plugin failures and retained Ticket history.
import { Effect, Logger } from "effect";
import { expect, it, vi } from "vitest";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { pluginRedactor } from "../../src/plugins/redact.ts";
import { runTicket, run } from "../../src/testing.ts";
import { configured, message, secret } from "../support/plugin/redact.ts";

it.each([secret, "abc12", "7k2q"])(
    "keeps bad URL %s out of tool output and logs, while naming its env reference",
    async (endpoint) => {
        const plugins = await configured(undefined, endpoint);
        const tool = plugins[0]?.tools[0];
        expect(tool).toBeDefined();

        if (tool === undefined) return;
        const logs: string[] = [];

        const output = await Effect.runPromise(
            tool
                .run({})
                .pipe(
                    Effect.provide(
                        Logger.layer([
                            Logger.make(
                                (event) =>
                                    void logs.push(
                                        JSON.stringify(event.message)
                                    )
                            ),
                        ])
                    )
                )
        );

        expect(output.text).toBe(message);
        expect(output).toMatchObject({ isError: true, unknownOutcome: true });
        expect(logs.join(" ")).toContain("Failed to parse URL");
        expect(logs.join(" ")).toContain("PRIVATE_ENDPOINT");
        expect(JSON.stringify({ output, logs })).not.toContain(endpoint);
    }
);

it.each([secret, "abc12"])(
    "keeps bad URL %s out of a real Ticket transcript and Approval messages",
    async (endpoint) => {
        const plugins = await configured(undefined, endpoint);
        const captured: string[] = [];

        const log = vi
            .spyOn(console, "log")
            .mockImplementation(
                (...args) => void captured.push(JSON.stringify(args))
            );

        try {
            const result = await run(
                runTicket({
                    plugin: () =>
                        definePlugin({ tools: plugins[0]?.tools ?? [] }),
                    policy: {
                        tools: [{ tool: "private_fetch", tier: "confirm" }],
                    },
                    answerApproval: () => "approve",
                    turns: [
                        {
                            calls: [
                                {
                                    id: "private-call",
                                    tool: "private_fetch",
                                    args: {},
                                },
                            ],
                        },
                        {
                            report: {
                                state: "blocked",
                                text: "A person must check.",
                            },
                        },
                    ],
                })
            );

            expect(JSON.stringify(result.journal.transcript)).toContain(
                message
            );
            expect(result.calls[0]?.output?.text).toBe(message);
            expect(JSON.stringify(result)).not.toContain(endpoint);
            expect(captured.join(" ")).toContain("Failed to parse URL");
            expect(captured.join(" ")).not.toContain(endpoint);
        } finally {
            log.mockRestore();
        }
    }
);

it("redacts literal punctuation and the longer of two env values, and keeps text that only looks alike", () => {
    const redact = pluginRedactor([
        { name: "TOKEN", value: "abc.def+" },
        { name: "LONGER", value: "abc.def+tail" },
    ]);

    expect(redact("abc.def+tail abc.def+ short abcXdef+")).toBe(
        "[redacted:env:LONGER] [redacted:env:TOKEN] short abcXdef+"
    );
    expect(pluginRedactor()("ordinary error")).toBe("ordinary error");
});

it("leaves an env value that the host did not hand to the plugin readable in its load failure", async () => {
    await expect(
        configured(() => {
            throw new Error("MODEL_SECRET_456 is the key of haumea's model");
        })
    ).rejects.toThrow("MODEL_SECRET_456 is the key of haumea's model");
});

it("redacts the plugin's own env setting in its load failure", async () => {
    await expect(
        configured((h) =>
            h.configure({
                settings: h.Settings()("private", h.anySettings),
                make: (settings) => {
                    throw new Error(
                        `no answer from ${String(settings["endpoint"])}`
                    );
                },
            })
        )
    ).rejects.toThrow("no answer from [redacted:env:PRIVATE_ENDPOINT]");
});
