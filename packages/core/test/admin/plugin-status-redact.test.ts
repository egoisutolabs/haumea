// Owns checks that successful status rows hide secrets before display limits apply.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { serve } from "../support/admin-plugins.ts";
import { configured, secret } from "../support/plugin/redact.ts";

it.each(["Effect"])(
    "redacts labels and values before cutting an %s status response",
    async () => {
        const rows = [
            { label: secret, value: secret },
            { label: "x".repeat(195) + secret, value: "hidden" },
            { label: "State", value: "x".repeat(190) + secret },
        ];

        const plugins = await configured((h) =>
            h.plugin({
                status: () => Effect.succeed(rows),
            })
        );

        const answer = await serve(...plugins).call();
        const mark = "[redacted:env:PRIVATE_ENDPOINT]";
        expect(answer.status).toBe(200);
        expect(JSON.parse(answer.text)[0].status).toEqual([
            { label: mark, value: mark },
            { label: "x".repeat(195) + mark.slice(0, 5), value: "" },
            { label: "State", value: "x".repeat(190) + mark.slice(0, 5) },
        ]);
        expect(answer.text).not.toContain(secret);
    }
);

it.each(["7k2q", "abc12"])(
    "redacts short env value %s in both status fields",
    async (endpoint) => {
        const plugins = await configured(
            (h) =>
                h.plugin({
                    status: () =>
                        Effect.succeed([{ label: endpoint, value: endpoint }]),
                }),
            endpoint
        );

        const answer = await serve(...plugins).call();
        expect(JSON.parse(answer.text)[0].status).toEqual([
            {
                label: "[redacted:env:PRIVATE_ENDPOINT]",
                value: "[redacted:env:PRIVATE_ENDPOINT]",
            },
        ]);
    }
);
