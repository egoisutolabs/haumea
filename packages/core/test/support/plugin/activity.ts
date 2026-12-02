// Fixtures for activity polling and delivery tests.
import type { ActivityEntry } from "../../../src/plugin.ts";
import type { Ticket } from "../../../src/core/models/ticket.ts";
import { decisionEntry } from "../../../src/admin/activity.ts";
import { loadPlugin, run } from "../../../src/testing.ts";
import { Effect, Layer } from "effect";
import { MemoryApprovalLog } from "../../../src/core/approvals.ts";
import { MemoryStore } from "../../../src/store/memory.ts";

/** The records the feed reads, in memory: the Store and the Approval record. */
export const MemoryState = Layer.mergeAll(MemoryStore, MemoryApprovalLog);

/** Make a Decision at a chosen activity time. */
export const decision = (id: string, at: number) => ({
    id,
    at: new Date(at).toISOString(),
    threadKey: "chat:t",
    triggerId: "message",
    kind: "ignore" as const,
    reason: "No work",
    policyVersion: "p",
});

/** The shared activity timestamp. */
export const at = "1970-01-01T00:00:01Z";

/** One notice for delivery tests. */
export const entry = decisionEntry(decision("d", 1000), undefined);

/** The hook as a plugin gives it: a function of the test that only records is run as an Effect. */
const watched =
    (activity: (entry: ActivityEntry) => void | Effect.Effect<void, unknown>) =>
    (entry: ActivityEntry): Effect.Effect<void, unknown> =>
        Effect.suspend(() => {
            const made = activity(entry);

            return Effect.isEffect(made) ? made : Effect.void;
        });

/** Load an activity hook through the real loader, in a plugin that holds one secret. */
export const watch = (
    activity: (entry: ActivityEntry) => void | Effect.Effect<void, unknown>
) =>
    run(
        loadPlugin(
            (h) =>
                h.plugin({ hooks: h.hooks({ activity: watched(activity) }) }),
            {
                // The secret that the host handed to this plugin: the test's failures carry it.
                secrets: { CLIENT_KEY: "broken-private-secret" },
            }
        )
    );

/** Make a Ticket with one Report, for either Store adapter. */
export const activityTicket = (at: number): Ticket => ({
    id: "t",
    title: "Fix it",
    originTriggerId: "message",
    threads: [],
    channels: [],
    mandate: {
        policyVersion: "p",
        strength: "explicit",
        rules: [],
        scope: "fix",
        actor: { source: "chat", id: "alice", human: true },
        basis: { via: "addressed", source: "chat", row: "direct" },
    },
    reports: [{ state: "ready", text: "Done", at: new Date(at).toISOString() }],
});

const iso = (at: number) => new Date(at).toISOString();

/** A Ticket that was opened at 1000 and has no Report yet. */
export const openedTicket = {
    ...activityTicket(1000),
    reports: [],
    assignments: [
        { id: "t:a0", state: "pending" as const, createdAt: iso(1000) },
    ],
};

/** An Approval request whose summary holds words that must reach no plugin. */
export const approvalRequest = {
    id: "ap1",
    ticketId: "t",
    tool: "deploy",
    summary: "environment=production token=hunter2",
    channels: [],
};
