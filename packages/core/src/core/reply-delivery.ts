// The delivery of a stored message: the `reply` effect handler, with its order, its retries and its giving up.
import { Context, Effect, Layer } from "effect";
import {
    EffectFailed,
    Later,
    Rejected,
    type EffectHandler,
} from "./effects.ts";
import { previousPartId } from "./message-parts.ts";
import { Channels } from "./ports.ts";
import { Receipts } from "./receipts.ts";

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
