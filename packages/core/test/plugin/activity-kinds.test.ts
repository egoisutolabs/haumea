// The activity kinds beyond the dashboard's three: opened Tickets, Approvals and calls with an unknown outcome.
import { describe, expect, it } from "vitest";
import { ticketEntries } from "../../src/admin/activity.ts";
import {
    approvalEntries,
    ticketEvents,
} from "../../src/plugins/activity/entries.ts";
import {
    activityTicket,
    approvalRequest as request,
    openedTicket as ticket,
} from "../support/plugin/activity.ts";

const iso = (at: number) => new Date(at).toISOString();

describe("plugin activity kinds", () => {
    it("reads an opened Ticket and its uncertain calls, and leaves the dashboard's entries as they were", () => {
        const cut = { callId: "c1", tool: "restart", at: iso(1002) };
        const events = ticketEvents({ ...ticket, uncertain: [cut] });
        expect(events).toEqual([
            {
                id: "t:opened",
                at: 1000,
                kind: "opened",
                state: "explicit",
                title: "Fix it",
                text: "fix",
                actor: "alice",
                source: "chat",
                ticketId: "t",
            },
            {
                id: "t:uncertain:c1",
                at: 1002,
                kind: "uncertain",
                state: "unknown",
                title: "Fix it",
                text: "The outcome of restart (call c1) is unknown.",
                ticketId: "t",
                tool: "restart",
                callId: "c1",
            },
        ]);
        // A person's check of the call changes neither its id nor its time.
        expect(
            ticketEvents({
                ...ticket,
                uncertain: [{ ...cut, checkedAt: iso(2000) }],
            })
        ).toEqual(events);
        expect(
            ticketEvents({ ...ticket, uncertain: [cut] }, 1001)
        ).toHaveLength(1);
        expect(ticketEvents(activityTicket(1000))).toEqual([]);
        expect(
            ticketEntries([{ ...ticket, uncertain: [cut] }]).map(
                (entry) => entry.kind
            )
        ).toEqual([]);
    });

    it.each([
        ["approve", "approve"],
        ["deny", "deny"],
        ["expired", "timeout"],
        ["superseded", "superseded"],
    ] as const)(
        "names the tool and the verdict of a %s Approval, never its arguments",
        (state, verdict) => {
            const entries = approvalEntries(
                { request, state, askedAt: 1000, settledAt: 1005 },
                "Fix it"
            );

            expect(
                entries.map(({ id, at, state: word }) => [id, at, word])
            ).toEqual([
                ["ap1:approval:asked", 1000, "asked"],
                ["ap1:approval:answered", 1005, verdict],
            ]);
            expect(
                entries.every(
                    (entry) => entry.tool === "deploy" && entry.ticketId === "t"
                )
            ).toBe(true);
            expect(JSON.stringify(entries)).not.toMatch(/hunter2|production/);
            expect(
                approvalEntries(
                    { request, state: "pending", askedAt: 1000 },
                    undefined
                )
            ).toMatchObject([{ id: "ap1:approval:asked", title: "t" }]);
            // A record from before the times were kept gives no entry.
            expect(
                approvalEntries(
                    { request, state: "pending", askedAt: 0 },
                    "Fix it"
                )
            ).toEqual([]);
        }
    );
});
