// Owns the rule for a plugin value that throws when the host reads it: the HTTP caller never gets the cause.
// The row or the panel shows the fixed failure line, and the redacted cause goes to the log.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { serve } from "../support/admin-plugins.ts";
import { configured, secret } from "../support/plugin/redact.ts";

const boom = (): string => {
    throw new Error(`boom ${secret}`);
};

it("shows the fixed failure row when a status row throws as the host reads it, and logs the redacted cause", async () => {
    const plugins = await configured((h) =>
        h.plugin({
            status: () =>
                Effect.sync(() => [
                    {
                        get label() {
                            return boom();
                        },
                        value: "x",
                    },
                ]),
        })
    );

    const server = serve(...plugins);
    const answer = await server.call();

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.text)[0].status).toEqual([
        { label: "Status", value: "Failed" },
    ]);
    expect(answer.text).not.toContain("boom");
    expect(server.logs.join("\n")).toContain(
        "boom [redacted:env:PRIVATE_ENDPOINT]"
    );
    expect(server.logs.join("\n")).not.toContain(secret);
});

it("shows the fixed failure line when a panel block throws as the host reads it, and logs the redacted cause", async () => {
    const plugins = await configured((h) =>
        h.plugin({
            panels: [
                {
                    id: "queue",
                    title: "Queue",
                    render: () =>
                        Effect.sync(() => [
                            {
                                kind: "text",
                                get text() {
                                    return boom();
                                },
                            },
                        ]),
                },
            ],
        })
    );

    const server = serve(...plugins);
    const list = JSON.parse((await server.call()).text);

    const answer = await server.call(
        { host: "localhost:3979" },
        "GET",
        list[0].panels[0].path
    );

    expect(answer.status).toBe(200);
    expect(JSON.parse(answer.text)).toEqual({ error: "Panel failed." });
    expect(server.logs.join("\n")).toContain(
        "boom [redacted:env:PRIVATE_ENDPOINT]"
    );
    expect(server.logs.join("\n")).not.toContain(secret);
});
