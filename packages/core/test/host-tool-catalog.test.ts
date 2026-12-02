// Registration errors must fail before an unclassified tool reaches the agent. Conditional tools still have
// a known identity for evidence and recovery when they are absent from a session.
import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { textOutput, type AgentTool } from "../src/agent/tool.ts";
import { hostToolCatalog } from "../src/executor/host/tool-catalog.ts";

const tool = (name: string): AgentTool => ({
    name,
    description: name,
    parameters: { type: "object", properties: {} },
    readOnlyHint: true,
    run: () => Effect.succeed(textOutput("done")),
});

describe("host tool registration", () => {
    it("keeps disabled tools known without offering them, and preserves construction order", () => {
        const catalog = hostToolCatalog<boolean>([
            { execution: { read: "direct" }, build: () => [tool("read")] },
            {
                execution: { write: "transaction" },
                build: (enabled) => (enabled ? [tool("write")] : []),
            },
        ]);

        expect(catalog.build(false).map((entry) => entry.name)).toEqual([
            "read",
        ]);
        expect(catalog.names.has("write")).toBe(true);
        expect(catalog.execution("write")).toBe("transaction");
        expect(catalog.build(true).map((entry) => entry.name)).toEqual([
            "read",
            "write",
        ]);
        expect(catalog.execution("haumea_unregistered")).toBeUndefined();
    });

    it("rejects duplicate registrations even when a factory would omit its tool", () => {
        expect(() =>
            hostToolCatalog([
                { execution: { write: "direct" }, build: () => [] },
                {
                    execution: { write: "transaction" },
                    build: () => [tool("write")],
                },
            ])
        ).toThrow("Two host tools are registered as write");
    });

    it("refuses a factory's tool that has no execution rule", () => {
        const catalog = hostToolCatalog([
            { execution: { read: "direct" }, build: () => [tool("write")] },
        ]);

        expect(() => catalog.build(undefined)).toThrow(
            "Host tool write has no execution rule"
        );
    });

    it("does not let a factory borrow another group's privileged name", () => {
        const catalog = hostToolCatalog([
            { execution: { read: "direct" }, build: () => [tool("write")] },
            { execution: { write: "transaction" }, build: () => [] },
        ]);

        expect(() => catalog.build(undefined)).toThrow(
            "Host tool write has no execution rule in its group"
        );
    });

    it("refuses two implementations with the same name in one session", () => {
        const catalog = hostToolCatalog([
            {
                execution: { read: "direct" },
                build: () => [tool("read"), tool("read")],
            },
        ]);

        expect(() => catalog.build(undefined)).toThrow(
            "Two host tools were built as read"
        );
    });
});
