// What the tests of the dashboard's Ticket routes share: the routes served on an Engine harness, and a Ticket.
import { Effect, Layer } from "effect";
import { Journal } from "../../src/agent/journal.ts";
import { ticketRoutes } from "../../src/admin/tickets.ts";
import { ApprovalLog, MemoryApprovalLog } from "../../src/core/approvals.ts";
import type { Ticket } from "../../src/core/models/ticket.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment } from "../../src/core/ports.ts";
import { Activities } from "../../src/executor/activity.ts";
import { PORT, served } from "../support/admin-routes.ts";
import { engineHarness } from "../support/harness.ts";

export const policy: PolicyConfig = {
    mode: "auto",
    rules: [],
    sources: {},
    tools: [
        { tool: "builds_echo", tier: "read" },
        { tool: "builds_env", tier: "confirm" },
        { tool: "deploy", tier: "auto", args: { target: "staging" } },
        { tool: "builds_drop", tier: "deny" },
    ],
};

/** A Ticket a person asked for in Ask. `change` replaces fields of it. */
export const ticket = (id: string, change: Partial<Ticket> = {}): Ticket => ({
    id,
    title: `Work ${id}`,
    mandate: {
        policyVersion: "p1",
        strength: "explicit",
        actor: { source: "console", id: "operator", human: true, name: "Ada" },
        basis: { via: "addressed", source: "console", row: "direct" },
        rules: [],
        scope: `Work ${id}`,
    },
    originTriggerId: `console:${id}`,
    threads: ["console:conv-1"],
    channels: [{ source: "console", address: "conv-1" }],
    reports: [],
    assignments: [
        {
            id: `a-${id}`,
            state: "running",
            createdAt: "2026-12-01T10:00:00.000Z",
        },
    ],
    ...change,
});

/** The Ticket routes on an Engine harness: its Store is the memory one, or SQLite under `HAUMEA_TEST_STORE`. */
export const ticketsServed = Effect.gen(function* () {
    const h = yield* engineHarness(policy, Assessment.Ignore({ reason: "no" }));

    const services = yield* Layer.build(
        Layer.mergeAll(
            MemoryApprovalLog,
            Activities.layer,
            Layer.succeedContext(h.context)
        )
    );

    return {
        call: yield* served(ticketRoutes(PORT), services),
        store: h.store,
        journal: yield* Effect.provideContext(Journal, services),
        log: yield* Effect.provideContext(ApprovalLog, services),
    };
});
