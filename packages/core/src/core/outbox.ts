// The outbox: each Channel message is a receipt plus a `reply` effect, stored in the caller's transaction.
// A port of dsh-superagent's `app/outbox.ts`. Haumea gives up a message after `MAX_ATTEMPTS`; dsh never does.
import { Clock, Effect, Layer } from "effect";
import { EffectQueue } from "./effects.ts";
import { handlers } from "./handlers.ts";
import { messageParts, partId } from "./message-parts.ts";
import { Channels, Outbox, Store, type OutboundMessage } from "./ports.ts";
import { Receipts } from "./receipts.ts";
import { REPLY, ReplyDelivery } from "./reply-delivery.ts";

export {
    Receipts,
    StoredMessage,
    type Receipt,
    type ReceiptState,
    type StuckReceipt,
} from "./receipts.ts";

export { MemoryReceipts } from "./receipts-memory.ts";

export {
    MAX_ATTEMPTS,
    ORDER_FAILURES,
    REPLY,
    ReplyDelivery,
} from "./reply-delivery.ts";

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
