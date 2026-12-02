// Tests starting settings and Policy for the bundled Source kinds.
import { describe, expect, it } from "vitest";
import { fieldsAt } from "../../src/cli/setup-file.ts";
import { sourceHome } from "./home.ts";

describe("bundled starting settings", () => {
    it.each([
        [
            "teams",
            {
                appId: "env:OPS_APP_ID",
                appPassword: "env:OPS_APP_PASSWORD",
                tenantId: "env:OPS_TENANT_ID",
            },
            {},
            true,
        ],
        [
            "github",
            {
                webhookSecret: "env:OPS_WEBHOOK_SECRET",
                auth: { type: "token", token: "env:OPS_TOKEN" },
                login: "env:OPS_LOGIN",
            },
            { ci: { unlistedUnaddressed: "inferred" } },
            true,
        ],
        [
            "datadog",
            { secret: "env:OPS_SECRET" },
            { monitors: { unlistedUnaddressed: "inferred" } },
            false,
        ],
        [
            "webhook",
            { secret: "env:OPS_SECRET", thread: "{thread}", text: "{text}" },
            { events: { unlistedUnaddressed: "inferred" } },
            false,
        ],
        ["console", {}, {}, false],
    ] as const)(
        "preserves %s setup",
        async (kind, settings, admission, people) => {
            const at = await sourceHome();
            await at.run("add", kind, "ops");
            expect(fieldsAt(at.config(), "sources")["ops"]).toEqual({
                kind,
                settings,
            });

            const part = fieldsAt(
                fieldsAt(fieldsAt(at.config(), "policy"), "sources"),
                "ops"
            );

            expect(part["admission"]).toEqual(admission);
            expect(at.said().includes("Nobody may ask")).toBe(people);
            expect(part["allowed"]).toEqual(
                kind === "console"
                    ? [{ id: "operator", name: "The person at the dashboard" }]
                    : []
            );
        }
    );
});
