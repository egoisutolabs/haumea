// The outbox: each Channel message is a receipt plus a `reply` effect, stored in the caller's transaction. A port of
// dsh-superagent's `app/outbox.ts`. The `reply` effect handler delivers a stored message, with its order, its retries
// and its giving up: haumea gives up a message after `MAX_ATTEMPTS`; dsh never does.
import { Context, Effect, Layer, Clock } from "effect";
import {
    EffectFailed,
    Later,
    Rejected,
    type EffectHandler,
    EffectQueue,
} from "./effects.ts";
import { previousPartId, messageParts, partId } from "./message-parts.ts";
import { Channels, Outbox, Store, type OutboundMessage } from "./ports.ts";
import { Receipts } from "./receipts.ts";
import { handlers } from "./handlers.ts";

export {
    Receipts,
    StoredMessage,
    type Receipt,
    type ReceiptState,
    type StuckReceipt,
} from "./receipts.ts";

export { MemoryReceipts } from "./receipts.ts";

/** The effect kind that sends one message. Its key is the message id. */
export const REPLY = "reply";

/** After this many failed attempts, haumea gives a message up and logs an error. */
export const MAX_ATTEMPTS = 12;

/** A failing message holds back later ones of its Ticket and conversation for this many attempts (dsh's threshold). */
export const ORDER_FAILURES = 3;

/** The service that holds the `reply` effect handler, built on the Source senders. */
export class ReplyDelivery extends Context.Service<
    ReplyDelivery,
    EffectHandler
>()("haumea/ReplyDelivery") {
    /**
     * Send one stored message: 5 seconds after a failure, doubled up to 10 minutes. A message waits behind an
     * earlier one of its Ticket to the same conversation. After `MAX_ATTEMPTS` failures it is given up.
     */
    static readonly layer = Layer.effect(
        ReplyDelivery,
        Effect.gen(function* () {
            const transport = yield* Channels;
            const receipts = yield* Receipts;

            const run = (_payload: string, id: string) =>
                Effect.gen(function* () {
                    const receipt = yield* receipts.get(id);

                    // A parked message runs again after a restart, as its effect does.
                    if (
                        receipt === undefined ||
                        (receipt.state !== "pending" &&
                            receipt.state !== "parked")
                    )
                        return;

                    if (
                        yield* receipts.behind(receipt.message, ORDER_FAILURES)
                    ) {
                        return yield* new Later({
                            reason: "An earlier message of this Ticket to this conversation waits.",
                        });
                    }

                    // A part waits for the part before it, also when the message is of no Ticket.
                    const before = previousPartId(id);

                    if (
                        before !== undefined &&
                        (yield* receipts.get(before))?.state === "pending"
                    ) {
                        return yield* new Later({
                            reason: "The part before this one waits.",
                        });
                    }

                    yield* transport.send(receipt.message).pipe(
                        Effect.andThen(receipts.settle(id, "delivered")),
                        Effect.catchTag("ChannelError", (error) =>
                            Effect.gen(function* () {
                                // Nothing was tried: the message waits for its Source, and is not given up
                                // for the time the Source is off.
                                if (error.off === true)
                                    return yield* new Later({
                                        reason: error.message,
                                    });

                                const attempts = yield* receipts.failed(
                                    id,
                                    error.message
                                );

                                // A refused message parks: it no longer holds back later messages of its Ticket.
                                if (error.rejected === true) {
                                    yield* receipts.settle(
                                        id,
                                        "parked",
                                        error.message
                                    );

                                    return yield* new Rejected({
                                        message: error.message,
                                    });
                                }

                                if (attempts < MAX_ATTEMPTS)
                                    return yield* new EffectFailed({
                                        message: error.message,
                                    });

                                yield* Effect.logError(
                                    "outbox gave up a message",
                                    {
                                        id,
                                        error: error.message,
                                    }
                                );
                                yield* receipts.settle(
                                    id,
                                    "abandoned",
                                    error.message
                                );
                            })
                        )
                    );
                });

            return {
                run,
                retry: ["5 seconds", "10 minutes"],
                limit: 4,
            } satisfies EffectHandler;
        })
    );
}

/**
 * The Outbox port: `send` stores the receipt and its `reply` effect in one transaction, which joins the caller's: a
 * message commits with the decision that sends it. A second send of the same id does nothing. A text longer than
 * its Source accepts is stored as several messages (`message-parts.ts`). `ReplyDelivery` sends
 * it later through the Source senders (`Channels`).
 */
export const OutboxLive = Layer.effect(
    Outbox,
    Effect.gen(function* () {
        const receipts = yield* Receipts;
        const queue = yield* EffectQueue;
        const store = yield* Store;
        const channels = yield* Channels;

        // An approval is one card with its buttons: it is short, and is never cut.
        const partsOf = (message: OutboundMessage) => {
            const max = channels.maxChars(message.channel.source);

            return max === undefined || message.purpose === "approval"
                ? [message.text]
                : messageParts(message.text, max);
        };

        return {
            send: (given: OutboundMessage) =>
                store.transact(
                    Effect.gen(function* () {
                        // The time of the first store stays with the message, however late it goes out.
                        const message: OutboundMessage = {
                            ...given,
                            storedAt: new Date(
                                yield* Clock.currentTimeMillis
                            ).toISOString(),
                        };

                        const [first = message.text, ...more] =
                            partsOf(message);

                        if (!(yield* receipts.put({ ...message, text: first })))
                            return;

                        yield* queue.enqueue(REPLY, message.id, "");

                        // The parts are stored in order, so each waits behind the one before it.
                        for (const [index, text] of more.entries()) {
                            const id = partId(message.id, index + 1);

                            if (yield* receipts.put({ ...message, id, text }))
                                yield* queue.enqueue(REPLY, id, "");
                        }
                    })
                ),
        };
    })
);

/** The handler of the `reply` effect, which sends the stored messages. */
export const outboxHandlers = Effect.gen(function* () {
    const reply = yield* ReplyDelivery;

    return handlers({ effects: { [REPLY]: reply } });
});
