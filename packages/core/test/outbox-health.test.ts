// A message that did not go out is visible where an operator looks: the health board has a degraded part for it,
// which `/health` and `/ready` name, and one sentence says how many there are, why, and where to act.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { MemoryReceipts, Receipts } from "../src/core/outbox.ts";
import {
    OUTBOUND,
    outboundHealth,
    undeliveredOf,
    undeliveredText,
} from "../src/core/outbox/health.ts";
import type { OutboundMessage } from "../src/core/ports.ts";
import { probeOf } from "../src/health-route.ts";

const message = (id: string): OutboundMessage => ({
    id,
    channel: { source: "incidents", address: "INC-7" },
    text: "The answer",
    purpose: "result",
    ticketId: "k-1",
});

it.effect(
    "counts a parked message, one given up and one that is retried, and not one that went out or only waits",
    () =>
        Effect.gen(function* () {
            const receipts = yield* Receipts;

            for (const id of ["parked", "retried", "given-up", "sent", "new"])
                yield* receipts.put(message(id));

            yield* receipts.failed(
                "parked",
                "Beacon has no incident INC-7 (404)."
            );
            yield* receipts.settle(
                "parked",
                "parked",
                "Beacon has no incident INC-7 (404)."
            );
            yield* receipts.failed("retried", "Beacon answered 500.");
            yield* receipts.failed("given-up", "Beacon answered 500.");
            yield* receipts.settle(
                "given-up",
                "abandoned",
                "Beacon answered 500."
            );
            yield* receipts.settle("sent", "delivered");

            const stuck = yield* receipts.stuck;

            expect(undeliveredOf(stuck)).toEqual({
                parked: 1,
                abandoned: 1,
                retried: 1,
                first: {
                    id: "parked",
                    source: "incidents",
                    error: "Beacon has no incident INC-7 (404).",
                },
            });

            const health = outboundHealth(stuck);

            expect(health).toEqual({
                state: "degraded",
                detail: "3 messages did not go out: 1 parked (the Source refused, and haumea does not try again by itself), 1 given up after the last attempt, 1 still tried again. The oldest is for incidents: Beacon has no incident INC-7 (404). The dashboard's Recovery page lists each with its cause and a Retry; a restart of haumea also tries a parked message again.",
            });

            // The probes name the part: haumea still runs and still takes work, and says that it owes a message.
            expect(probeOf({ [OUTBOUND]: { ...health, since: 1 } })).toEqual({
                failed: [],
                degraded: [OUTBOUND],
                blocking: [],
            });
        }).pipe(Effect.provide(MemoryReceipts))
);

it("says nothing while every message went out", () => {
    expect(undeliveredText(undeliveredOf([]))).toBeUndefined();
    expect(outboundHealth([])).toEqual({
        state: "ok",
        detail: "every message went out",
    });
});
