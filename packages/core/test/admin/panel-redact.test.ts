// Owns checks that every panel text is redacted before it reaches the browser or log.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import type { PluginPanel } from "../../src/plugins/panel.ts";
import { pluginRedactor } from "../../src/plugins/redact.ts";
import { redactPlugin } from "../../src/plugins/redact/bind.ts";
import { serve } from "../support/admin-plugins.ts";

const secret = "private-token";
const redact = pluginRedactor([{ name: "PANEL_TOKEN", value: secret }]);
const mark = "[redacted:env:PANEL_TOKEN]";
const path = "/api/plugin-panel?plugin=0&panel=0";

const serverFor = (render: PluginPanel["render"]) =>
    serve(
        redactPlugin(
            loadedPlugin(
                "queue",
                API.plugin({
                    panels: [{ id: secret, title: secret, pin: true, render }],
                })
            ),
            redact
        )
    );

it("redacts every text field, hides secret URLs and cuts text after redaction", async () => {
    const long = `${"x".repeat(195)}${secret}${"y".repeat(100)}`;

    const server = serverFor(() =>
        Effect.sync(() => [
            { kind: "text", text: long },
            { kind: "rows", rows: [{ label: secret, value: long }] },
            { kind: "table", columns: [secret], rows: [[long]] },
            { kind: "meter", label: secret, value: 2, max: 5 },
            { kind: "link", label: secret, href: "https://example.test" },
            {
                kind: "link",
                label: "Private",
                href: `https://example.test?token=${secret}`,
            },
        ])
    );

    const inventory = await server.call();
    expect(JSON.parse(inventory.text)[0].panels).toEqual([
        { id: mark, title: mark, pin: true, path },
    ]);
    const response = await server.call(undefined, "GET", path);
    const cut = redact(long).slice(0, 200);
    expect(JSON.parse(response.text)).toEqual({
        blocks: [
            { kind: "text", text: cut },
            { kind: "rows", rows: [{ label: mark, value: cut }] },
            { kind: "table", columns: [mark], rows: [[cut]] },
            { kind: "meter", label: mark, value: 2, max: 5 },
            { kind: "link", label: mark, href: "https://example.test" },
            { kind: "text", text: "Private (link hidden)" },
        ],
    });
    expect(cut).toHaveLength(200);
    expect(response.text + inventory.text).not.toContain(secret);
});

it("redacts the cause of a failed render and returns only a short failure line", async () => {
    const server = serverFor(() => {
        throw new Error(`offline ${secret}`);
    });

    const response = await server.call(undefined, "GET", path);
    expect(JSON.parse(response.text)).toEqual({ error: "Panel failed." });
    expect(response.text + server.logs.join(" ")).not.toContain(secret);
    expect(server.logs.join(" ")).toContain(mark);
});

it("redacts malformed block values while logging their place", async () => {
    const server = serverFor(() => {
        // SAFETY: an untyped plugin can return an unknown block.
        return Effect.succeed([
            { kind: "text", text: "ok" },
            { kind: secret },
        ]) as never;
    });

    expect(
        JSON.parse((await server.call(undefined, "GET", path)).text)
    ).toEqual({ error: "Panel failed." });
    expect(server.logs.join(" ")).not.toContain(secret);
    expect(server.logs.join(" ")).toContain("[1]");
});
