// The feed gives the new activity kinds from both sets of records, one time each.
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApprovalLog } from "../../src/core/approvals.ts";
import { Store } from "../../src/core/ports.ts";
import type { ActivityEntry } from "../../src/plugin.ts";
import { newActivityPoll } from "../../src/plugins/activity.ts";
import { Plugins } from "../../src/plugins/load.ts";
import { sqliteAt } from "../../src/store/sqlite/live.ts";
import {
    approvalRequest as request,
    MemoryState,
    openedTicket as ticket,
    watch,
} from "../support/plugin/activity.ts";

afterEach(() => vi.restoreAllMocks());

const iso = (at: number) => new Date(at).toISOString();

describe("plugin activity kinds", () => {
    it.each([
        ["memory", MemoryState],
        ["sqlite", sqliteAt(":memory:")],
    ] as const)(
        "gives each new kind one time on %s, in time order within its record",
        async (_name, layer) => {
            const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
            const notices: ActivityEntry[] = [];
            const plugin = await watch((event) => void notices.push(event));

            const seen = (count: number) =>
                Effect.promise(() =>
                    vi.waitFor(() => expect(notices).toHaveLength(count))
                );

            await Effect.runPromise(
                Effect.gen(function* () {
                    const store = yield* Store;
                    const log = yield* ApprovalLog;
                    const poll = yield* newActivityPoll(1000);
                    yield* store.saveTicket(ticket);
                    yield* log.put(request);
                    yield* poll;
                    yield* seen(2);
                    expect(notices.map((notice) => notice.id)).toEqual([
                        "t:opened",
                        "ap1:approval:asked",
                    ]);
                    expect(notices[1]).toMatchObject({
                        kind: "approval",
                        title: "Fix it",
                        tool: "deploy",
                    });

                    clock.mockReturnValue(1003);
                    yield* log.settle("ap1", "deny");
                    yield* store.saveTicket({
                        ...ticket,
                        uncertain: [
                            { callId: "c1", tool: "restart", at: iso(1003) },
                        ],
                    });
                    yield* poll;
                    yield* poll;
                    yield* seen(4);
                    expect(
                        notices
                            .slice(2)
                            .map((notice) => [notice.id, notice.state])
                    ).toEqual([
                        ["t:uncertain:c1", "unknown"],
                        ["ap1:approval:answered", "deny"],
                    ]);
                    expect(JSON.stringify(notices)).not.toContain("hunter2");
                }).pipe(
                    Effect.scoped,
                    Effect.provideService(Plugins, [plugin]),
                    Effect.provide(layer)
                )
            );
        }
    );
});
