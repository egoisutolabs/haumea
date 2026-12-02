// A Source of plain functions under the real outbox: a send that can never work parks with its reason and is not
// tried again, a send that failed is tried again, and an approval is one message within the kind's limit.
import { Effect, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, it } from "vitest";
import { Channels, type OutboundMessage } from "../../src/core/ports.ts";
import {
    MemoryReceipts,
    Receipts,
    ReplyDelivery,
} from "../../src/core/outbox.ts";
import type { Api, SourceFields } from "../../src/plugin.ts";
import { SourceChannels, Sources } from "../../src/sources/registry.ts";
import { loadPlugin, run } from "../../src/testing.ts";

const message: OutboundMessage = {
    id: "m1",
    channel: { source: "team", address: "c1" },
    text: "Done.",
    purpose: "result",
};

type Send = NonNullable<SourceFields<Record<string, never>>["send"]>;

/** Run `body` with the outbox's delivery on one instance `team` of a kind with this `send`. */
const withOutbox = async <A, E>(
    parts: (haumea: Api) => { send: Send; maxChars?: number },
    body: Effect.Effect<A, E, Channels | Receipts | ReplyDelivery>
) => {
    const plugin = await run(
        loadPlugin((haumea) =>
            haumea.source({
                kind: "chat",
                description: "A chat.",
                settings: haumea.Schema.Struct({}),
                ...parts(haumea),
            })
        )
    );

    const [kind] = plugin.sources;

    if (kind === undefined) throw new Error("Missing Source");

    const instance = await Effect.runPromise(kind.load("team", {}));

    const channels = SourceChannels.pipe(
        Layer.provide(
            Layer.succeed(Sources, {
                instances: [{ ...instance, enabled: true }],
            })
        )
    );

    return Effect.runPromise(
        Effect.scoped(body).pipe(
            Effect.provide(
                ReplyDelivery.layer.pipe(
                    Layer.provideMerge(Layer.merge(channels, MemoryReceipts)),
                    Layer.provide(FetchHttpClient.layer)
                )
            )
        )
    );
};

it("parks a message that the Source says can never be sent, with the reason, and does not send it again", async () => {
    let attempts = 0;

    const stuck = await withOutbox(
        () => ({
            send: () =>
                Effect.sync(() => {
                    attempts += 1;

                    return {
                        retry: false,
                        reason: "The channel c1 was deleted.",
                    };
                }),
        }),
        Effect.gen(function* () {
            const receipts = yield* Receipts;
            const delivery = yield* ReplyDelivery;

            yield* receipts.put(message);

            const failure = yield* Effect.flip(delivery.run("", message.id, 0));

            // The effect queue parks a `Rejected` effect: it has no timer, and runs again only after a restart.
            expect(failure._tag).toBe("Rejected");

            return yield* receipts.stuck;
        })
    );

    expect(attempts).toBe(1);
    expect(stuck).toHaveLength(1);
    expect(stuck[0]).toMatchObject({
        state: "parked",
        error: "The channel c1 was deleted.",
    });
});

it("tries a send that failed again, and delivers it when the provider is back", async () => {
    let attempts = 0;

    const state = await withOutbox(
        () => ({
            send: () =>
                Effect.promise(async () => {
                    attempts += 1;

                    if (attempts < 3) throw new Error("503");
                }),
        }),
        Effect.gen(function* () {
            const receipts = yield* Receipts;
            const delivery = yield* ReplyDelivery;

            yield* receipts.put(message);

            for (let attempt = 0; attempt < 3; attempt++)
                yield* delivery
                    .run("", message.id, attempt)
                    .pipe(Effect.ignore);

            return (yield* receipts.get(message.id))?.state;
        })
    );

    expect(attempts).toBe(3);
    expect(state).toBe("delivered");
});

it("sends an approval as one message within the kind's limit, with the answer line whole", async () => {
    const sent: Array<string> = [];

    await withOutbox(
        () => ({
            maxChars: 200,
            send: (given) => Effect.succeed(void sent.push(given.text)),
        }),
        Effect.gen(function* () {
            const transport = yield* Channels;

            yield* transport
                .send({
                    ...message,
                    text: "Approval needed. ".repeat(40),
                    purpose: "approval",
                    approvalId: "T1:call-1",
                })
                .pipe(Effect.orDie);
            yield* transport.send(message).pipe(Effect.orDie);
        })
    );

    expect(sent).toHaveLength(2);
    expect(sent[0]).toHaveLength(200);
    expect(sent[0]).toMatch(
        /^Approval needed\. .*…\n\nReply `approve T1:call-1` or `deny T1:call-1`\.$/
    );
    expect(sent[1]).toBe("Done.");
});

it("gives send the tool and the summary of an approval through the durable outbox, and only the id for an older message", async () => {
    const got: Array<unknown> = [];

    await withOutbox(
        () => ({
            buttons: true,
            send: (given) => Effect.succeed(void got.push(given.approval)),
        }),
        Effect.gen(function* () {
            const receipts = yield* Receipts;
            const delivery = yield* ReplyDelivery;

            const card: OutboundMessage = {
                ...message,
                id: "T1:call-1:0",
                text: "Approval needed for **Restart checkout**: `restart` with service=checkout.",
                purpose: "approval",
                approvalId: "T1:call-1",
                approval: { tool: "restart", summary: "service=checkout" },
            };

            // A message that haumea stored before it recorded the tool: the stored shape has no `approval`.
            const { approval: _later, ...older } = {
                ...card,
                id: "T1:call-0:0",
                approvalId: "T1:call-0",
            };

            yield* receipts.put(card);
            yield* receipts.put(older);
            yield* delivery.run("", card.id, 0);
            yield* delivery.run("", older.id, 0);
        })
    );

    expect(got).toEqual([
        { id: "T1:call-1", tool: "restart", summary: "service=checkout" },
        { id: "T1:call-0" },
    ]);
});
