// Owns checks of a plugin's frame block: its limits, its policy, its redaction and its guarded address.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { FRAME_POLICY } from "../../src/admin/panel.ts";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import type { PluginPanel } from "../../src/plugins/panel.ts";
import { pluginRedactor } from "../../src/plugins/redact.ts";
import { redactPlugin } from "../../src/plugins/redact/bind.ts";
import { serve } from "../support/admin-plugins.ts";

const secret = "private-token";
const redact = pluginRedactor([{ name: "FRAME_TOKEN", value: secret }]);
const panelPath = "/api/plugin-panel?plugin=0&panel=0";

const opening = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`;

const serverFor = (render: PluginPanel["render"]) =>
    serve(
        redactPlugin(
            loadedPlugin(
                "chart",
                API.plugin({
                    panels: [{ id: "chart", title: "Chart", render }],
                })
            ),
            redact
        )
    );

it("gives the dashboard an address and no HTML, and serves the redacted document under the policy", async () => {
    const server = serverFor(() =>
        Effect.sync(() => [
            { kind: "text", text: "Above" },
            { kind: "frame", html: `<p>${secret}</p><script>1</script>` },
            { kind: "frame", html: "<p>Tall</p>", height: 400 },
        ])
    );

    const panel = JSON.parse(
        (await server.call(undefined, "GET", panelPath)).text
    );

    expect(JSON.stringify(panel)).not.toContain("<p>");
    expect(panel.blocks[1]).toEqual({
        kind: "frame",
        path: expect.stringMatching(
            /^\/api\/plugin-frame\?plugin=0&panel=0&block=1&v=[0-9a-f]{16}$/
        ),
        height: 320,
    });
    expect(panel.blocks[2].height).toBe(400);
    expect(panel.blocks[2].path).not.toBe(panel.blocks[1].path);

    const frame = await server.call(undefined, "GET", panel.blocks[1].path);
    expect(frame.status).toBe(200);
    expect(frame.text).toBe(
        `${opening}<p>[redacted:env:FRAME_TOKEN]</p><script>1</script>`
    );
    expect(frame.headers.get("content-type")).toContain("text/html");
    expect(frame.headers.get("content-security-policy")).toBe(
        `${FRAME_POLICY}; sandbox allow-scripts; frame-ancestors 'self'`
    );
    expect(frame.headers.get("cache-control")).toBe("no-store");
    expect(frame.headers.get("referrer-policy")).toBe("no-referrer");
});

it("gives a changed document a new address, so the dashboard loads it again", async () => {
    let count = 1;

    const server = serverFor(() =>
        Effect.sync(() => [{ kind: "frame", html: `<p>${count}</p>` }])
    );

    const read = async () =>
        JSON.parse((await server.call(undefined, "GET", panelPath)).text)
            .blocks[0].path;

    const first = await read();
    expect(await read()).toBe(first);
    count = 2;
    expect(await read()).not.toBe(first);
});

it("refuses the frame's own origin and other sites, and answers 404 without a frame", async () => {
    const server = serverFor(() =>
        Effect.sync(() => [
            { kind: "text", text: "No frame" },
            { kind: "frame", html: "<p>Chart</p>" },
        ])
    );

    const path = "/api/plugin-frame?plugin=0&panel=0&block=1";

    for (const headers of [
        { host: "localhost:3979", origin: "null" },
        { host: "localhost:3979", origin: "https://evil.example" },
        { host: "evil.example:3979" },
    ])
        expect((await server.call(headers, "GET", path)).status).toBe(403);

    for (const query of [
        "?plugin=0&panel=0&block=0",
        "?plugin=0&panel=0&block=9",
        "?plugin=0&panel=0",
        "?plugin=3&panel=0&block=1",
    ]) {
        const missing = await server.call(
            undefined,
            "GET",
            `/api/plugin-frame${query}`
        );

        expect(missing.status).toBe(404);
        expect(missing.text).toBe("");
    }

    const failing = serverFor(() => {
        throw new Error("offline");
    });

    expect((await failing.call(undefined, "GET", path)).status).toBe(404);
    expect(failing.logs.join(" ")).toContain("offline");
});
