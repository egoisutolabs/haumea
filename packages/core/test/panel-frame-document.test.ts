// Owns checks of a frame block's limits and of the policy the host puts before the plugin's document.
import { Schema } from "effect";
import { expect, it } from "vitest";
import { FRAME_POLICY, frameDocument } from "../src/admin/panel.ts";
import { PanelDocument } from "../src/plugins/panel.ts";

const opening = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">`;

const decode = Schema.decodeUnknownSync(PanelDocument, {
    onExcessProperty: "error",
});

it("accepts a frame of at most 200,000 characters and a height from 80 to 800 pixels", () => {
    const frame = { kind: "frame", html: "x".repeat(200_000) };
    expect(
        decode([frame, { ...frame, height: 80 }, { ...frame, height: 800 }])
    ).toHaveLength(3);

    for (const bad of [
        { ...frame, html: "x".repeat(200_001) },
        { ...frame, html: "" },
        { ...frame, height: 79 },
        { ...frame, height: 801 },
        { ...frame, height: 100.5 },
        { ...frame, sandbox: "allow-same-origin" },
    ])
        expect(() => decode([bad])).toThrow();
});

it.each([
    "<!doctype html><html><head><title>Chart</title></head><body>Hi</body></html>",
    "<p>No head at all</p>",
    "<!-- <head> --><script>fetch('https://example.test')</script>",
    '<html data-x="<head>"><script>fetch("https://example.test")</script>',
])("puts the host's policy before everything of the plugin: %s", (html) => {
    expect(FRAME_POLICY).toBe(
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:"
    );
    expect(frameDocument(html)).toBe(`${opening}${html}`);
});
