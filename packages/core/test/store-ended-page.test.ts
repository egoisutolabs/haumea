// The ended Tickets, one page at a time, the newest activity first: what a search of past work pages through. It
// reads no open Ticket, keeps the order across pages (also for Tickets of one instant), and filters by the Source,
// the sender and the time in the Store's own read. On the memory Store and on SQLite.
import { expect, it } from "@effect/vitest";
import { Effect, type Layer } from "effect";
import type { Ticket } from "../src/core/models/ticket.ts";
import { type ActivityCursor, Store } from "../src/core/ports.ts";
import { ticketActivityAt } from "../src/store/activity.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { sqliteAt } from "../src/store/sqlite/live.ts";

const STORES: ReadonlyArray<
    readonly [string, () => Layer.Layer<Store, unknown>]
> = [
    ["memory", () => MemoryStore],
    ["sqlite", () => sqliteAt(":memory:")],
];

const ticket = (
    id: string,
    endedAt: string | undefined,
    source = "teams",
    actor = "alice"
): Ticket => {
    const open: Ticket = {
        id,
        title: id,
        mandate: {
            policyVersion: "p1",
            strength: "explicit",
            actor: { source, id: actor, human: true },
            basis: { via: "addressed", source, row: "ops" },
            rules: [],
            scope: "Work",
        },
        originTriggerId: `t-${id}`,
        threads: [`${source}:c1`],
        channels: [{ source, address: "c1" }],
        reports: [],
    };

    return endedAt === undefined
        ? open
        : {
              ...open,
              ended: { by: "executor", outcome: "completed", at: endedAt },
          };
};

const DAY = "2026-12-01T";

for (const [name, layer] of STORES)
    it.effect(
        `pages the ended Tickets newest first, with filters, on ${name}`,
        () =>
            Effect.gen(function* () {
                const store = yield* Store;

                const all = [
                    ticket("k-1", `${DAY}01:00:00Z`),
                    ticket("k-2", `${DAY}02:00:00Z`, "github", "bob"),
                    // Two of one instant: the id decides, and no page loses or repeats one.
                    ticket("k-3b", `${DAY}03:00:00Z`),
                    ticket("k-3a", `${DAY}03:00:00Z`, "teams", "bob"),
                    ticket("k-4", `${DAY}04:00:00Z`),
                    ticket("k-open", undefined),
                ];

                for (const each of all) yield* store.saveTicket(each);

                const ids = (found: ReadonlyArray<Ticket>) =>
                    found.map((each) => each.id);

                expect(ids(yield* store.endedPage(undefined, 10))).toEqual([
                    "k-4",
                    "k-3a",
                    "k-3b",
                    "k-2",
                    "k-1",
                ]);

                // Pages of two, each from the place of the last Ticket of the page before.
                const paged: string[] = [];
                let before: ActivityCursor | undefined;

                for (;;) {
                    const page = yield* store.endedPage(before, 2);
                    const last = page.at(-1);

                    paged.push(...ids(page));

                    if (last === undefined) break;

                    before = { at: ticketActivityAt(last), id: last.id };
                }

                expect(paged).toEqual(["k-4", "k-3a", "k-3b", "k-2", "k-1"]);

                expect(
                    ids(
                        yield* store.endedPage(undefined, 10, {
                            source: "github",
                        })
                    )
                ).toEqual(["k-2"]);
                expect(
                    ids(yield* store.endedPage(undefined, 10, { actor: "bob" }))
                ).toEqual(["k-3a", "k-2"]);
                expect(
                    ids(
                        yield* store.endedPage(undefined, 10, {
                            source: "teams",
                            since: Date.parse(`${DAY}02:30:00Z`),
                            until: Date.parse(`${DAY}03:00:00Z`),
                        })
                    )
                ).toEqual(["k-3a", "k-3b"]);
                // A cursor with a time alone starts at that time.
                expect(
                    ids(
                        yield* store.endedPage(
                            { at: Date.parse(`${DAY}02:00:00Z`) },
                            10
                        )
                    )
                ).toEqual(["k-2", "k-1"]);
                expect(yield* store.endedPage(undefined, 0)).toEqual([]);
            }).pipe(Effect.provide(layer()))
    );
