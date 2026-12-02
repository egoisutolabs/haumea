// Owns checks of panel registration and the closed document language.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin, partsLine } from "../../src/plugins/loaded.ts";
import { PanelDocument } from "../../src/plugins/panel.ts";

const decode = Schema.decodeUnknownSync(PanelDocument, {
    onExcessProperty: "error",
});

const cells = (length: number) => Array.from({ length }, () => "cell");

it("loads and lists panels and keeps ids local to their plugin", () => {
    const panel = {
        id: "queue",
        title: "Queue",
        pin: true,
        render: () => Effect.sync(() => []),
    };

    const parts = API.plugin({ panels: [panel] });
    const loaded = loadedPlugin("one", parts);
    expect(loaded.panels).toEqual([
        {
            id: "queue",
            title: "Queue",
            pin: true,
            render: expect.any(Function),
        },
    ]);
    expect(partsLine(loaded)).toContain("panels queue");
    expect(loadedPlugin("two", parts).panels).toHaveLength(1);
    expect(() => loadedPlugin("one", [parts, parts])).toThrow(
        'Panel id "queue" is repeated'
    );
});

it.each([
    { id: "queue", title: "Queue", render: "bad" },
    { id: "", title: "Queue", render: () => Effect.sync(() => []) },
    {
        id: "queue",
        title: "Queue",
        pin: "yes",
        render: () => Effect.sync(() => []),
    },
    {
        id: "queue",
        title: "Queue",
        script: "run",
        render: () => Effect.sync(() => []),
    },
])("refuses malformed panel registration before calling render", (panel) => {
    // SAFETY: this models untyped plugin code at the public boundary.
    const parts = { panels: [panel] } as never;
    expect(() => loadedPlugin("one", API.plugin(parts))).toThrow("`panels[0].");
});

it("accepts exactly twelve blocks, fifty rows and eight columns", () => {
    const table = {
        kind: "table",
        columns: cells(8),
        rows: Array.from({ length: 50 }, () => cells(8)),
    };

    const blocks = Array.from({ length: 12 }, () => table);
    expect(decode(blocks)).toEqual(blocks);
    expect(() => decode([...blocks, table])).toThrow();
    expect(() =>
        decode([{ ...table, rows: [...table.rows, cells(8)] }])
    ).toThrow('["rows"]');
    expect(() => decode([{ ...table, columns: cells(9) }])).toThrow(
        '["columns"]'
    );
    expect(() => decode([{ ...table, rows: [cells(9)] }])).toThrow(
        '["rows"][0]'
    );
    expect(() => decode([{ ...table, rows: [cells(2)] }])).toThrow(
        "one cell per column"
    );
});

it.each([
    { kind: "script", text: "alert(1)" },
    { kind: "text", text: "safe", html: "<script>" },
    { kind: "link", label: "run", href: "javascript:alert(1)" },
    { kind: "link", label: "run", href: "data:text/html,bad" },
    { kind: "link", label: "run", href: "/api/policy" },
    {
        kind: "link",
        label: "run",
        href: "https://example.test/" + "x".repeat(200),
    },
    { kind: "meter", label: "bad", value: Infinity, max: 100 },
    { kind: "meter", label: "bad", value: 1, max: 0 },
    { kind: "meter", label: "bad", value: -1, max: 10 },
    { kind: "meter", label: "bad", value: 11, max: 10 },
    { kind: "rows", rows: [{ label: "bad", value: 5 }] },
])("refuses a bad block and names its place", (block) => {
    expect(() => decode([{ kind: "text", text: "valid" }, block])).toThrow(
        "[1]"
    );
});

it("accepts HTTP and HTTPS links and bounds rows blocks too", () => {
    for (const href of ["http://example.test", "https://example.test"]) {
        expect(decode([{ kind: "link", label: "Open", href }])).toHaveLength(1);
    }

    const rows = Array.from({ length: 50 }, () => ({
        label: "Queue",
        value: "1",
    }));

    expect(decode([{ kind: "rows", rows }])).toHaveLength(1);
    expect(() => decode([{ kind: "rows", rows: [...rows, rows[0]] }])).toThrow(
        '["rows"]'
    );
});
