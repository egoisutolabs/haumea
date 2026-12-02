// A write that a restart cut is looked up (`reconcile`) also when a person had to approve it: under a hook that
// asks for a confirmation, and under the tier `confirm`. The confirmation is for the write, which does not run
// again; the lookup only reads. A hook that refuses still stops the lookup, and the call stays for a person. On
// memory and SQLite.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { describe } from "vitest";
import { textOutput, type AgentTool } from "../../src/agent/tool.ts";
import type { ToolTier } from "../../src/core/policy/config.ts";
import { pluginGates } from "../../src/plugins/gates.ts";
import { ConfirmationRequired } from "../../src/plugin.ts";
import { loadPlugin } from "../../src/testing.ts";
import { RECORDS, toolRunFixture } from "../support/tool-run.ts";

/** What the guarding hook of the test answers. */
type Guarding = "nothing" | "confirm" | "ConfirmationRequired" | "deny";

/** A deploy tool whose write a restart cut, with a lookup, under a plugin's hook and a tier of the Policy. */
const fixture = (
    kind: (typeof RECORDS)[number],
    guarding: Guarding,
    tier: ToolTier
) =>
    Effect.gen(function* () {
        const lookups: Array<string> = [];
        const asked: Array<string> = [];
        const writes: Array<string> = [];

        const guard = yield* loadPlugin((haumea) =>
            haumea.plugin({
                name: "deploys",
                hooks: haumea.hooks({
                    toolCall: (event) =>
                        Effect.gen(function* () {
                            asked.push(`${event.call.tool} ${event.purpose}`);

                            if (guarding === "ConfirmationRequired")
                                return yield* new ConfirmationRequired({
                                    reason: "Deploy to production",
                                });

                            if (guarding === "confirm")
                                return { confirm: "Deploy to production" };

                            return guarding === "deny"
                                ? { deny: "Deploys are frozen." }
                                : undefined;
                        }),
                }),
            })
        );

        const deploy: AgentTool = {
            name: "deploys_start",
            description: "Start a deploy.",
            parameters: {},
            readOnlyHint: false,
            run: () =>
                Effect.sync(() => {
                    writes.push("run");

                    return textOutput("started");
                }),
            reconcile: (_args, call) =>
                Effect.sync(() => {
                    lookups.push(call?.id ?? "");

                    return "done" as const;
                }),
        };

        const h = yield* toolRunFixture(
            kind,
            [deploy],
            { deploys_start: tier },
            pluginGates([guard])
        );

        // The write began and the process stopped before its outcome was stored: an intent, and no outcome.
        yield* h.journal.begin({
            id: "cut-deploy",
            ticketId: h.ticket.id,
            tool: deploy.name,
            args: { env: "production" },
            replay: "unsafe",
        });

        return { ...h, lookups, asked, writes };
    });

for (const kind of RECORDS)
    describe(`reconcile of a cut write that a person had to approve, on ${kind}`, () => {
        it.effect.each([
            ["a hook that answers { confirm }", "confirm", "auto"],
            [
                "a hook that fails with ConfirmationRequired",
                "ConfirmationRequired",
                "auto",
            ],
            ["the tier confirm", "nothing", "confirm"],
            ["the tier confirm and a confirming hook", "confirm", "confirm"],
        ] as const)(
            "asks the tool's lookup under %s, runs no write and asks no person",
            ([, guarding, tier]) =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind, guarding, tier);

                    expect(yield* h.recover).toEqual([]);

                    // The lookup was asked with the id of the cut call, and the write did not run again.
                    expect(h.lookups).toEqual(["cut-deploy"]);
                    expect(h.writes).toEqual([]);
                    // The hook heard of the lookup, and can tell it from a new call.
                    expect(h.asked).toEqual(["deploys_start reconcile"]);
                    expect(
                        yield* h.journal.outcome(h.ticket.id, "cut-deploy")
                    ).toMatchObject({ isError: false, reconciled: "done" });
                    expect(yield* h.unchecked).toEqual([]);
                })
        );

        it.effect(
            "does not ask the lookup when a hook refuses, and keeps the call for a person",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind, "deny", "auto");

                    expect(yield* h.recover).toEqual([
                        { callId: "cut-deploy", tool: "deploys_start" },
                    ]);
                    expect(h.lookups).toEqual([]);
                    expect(h.writes).toEqual([]);
                    expect(yield* h.unchecked).toEqual(["cut-deploy"]);
                    expect(
                        yield* h.journal.outcome(h.ticket.id, "cut-deploy")
                    ).toMatchObject({ isError: true, unknownOutcome: true });
                })
        );
    });
