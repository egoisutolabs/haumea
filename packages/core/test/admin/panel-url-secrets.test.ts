// Owns panel URL checks after each component is decoded.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { panelView } from "../../src/admin/panel.ts";
import { definePlugin } from "../../src/plugins/contribution.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { redactPlugin } from "../../src/plugins/redact/bind.ts";
import { pluginRedactor } from "../../src/plugins/redact.ts";

const secret = "key+123";
const encoded = "key%2B123";

it.each([
    `https://${encoded}.example.test/`,
    `https://example.test/${encoded}`,
    `https://example.test/?${encoded}=value`,
    `https://example.test/?token=${encoded}`,
    `https://example.test/#${encoded}`,
    `https://${encoded}:password@example.test/`,
    `https://user:${encoded}@example.test/`,
    "https://example.test/?token=key+123",
    "https://example.test/?token=key%2b123&broken=%FF",
])(
    "hides a link with a secret in a decoded URL component: %s",
    async (href) => {
        const panel = {
            id: "private",
            title: "Private",
            render: () =>
                Effect.succeed([
                    { kind: "link" as const, label: "Open", href },
                ]),
        };

        const plugin = redactPlugin(
            loadedPlugin("private", definePlugin({ panels: [panel] })),
            pluginRedactor([{ name: "TOKEN", value: secret }])
        );

        expect(await Effect.runPromise(panelView(plugin, panel))).toEqual({
            blocks: [{ kind: "text", text: "Open (link hidden)" }],
        });
    }
);

it("keeps ordinary encoded links intact", async () => {
    const href =
        "https://example.test/hello%20world?value=a%2Bb&bad=%FF#more%20text";

    const panel = {
        id: "public",
        title: "Public",
        render: () =>
            Effect.succeed([{ kind: "link" as const, label: "Open", href }]),
    };

    const plugin = redactPlugin(
        loadedPlugin("public", definePlugin({ panels: [panel] })),
        pluginRedactor([{ name: "TOKEN", value: secret }])
    );

    expect(await Effect.runPromise(panelView(plugin, panel))).toEqual({
        blocks: [{ kind: "link", label: "Open", href }],
    });
});
