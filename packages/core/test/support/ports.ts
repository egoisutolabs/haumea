// Test adapters of the two message ports: an Outbox that records or answers each message, and the Source facts
// without a sender (a test that sends past the outbox dies).
import { Effect, Layer, Ref } from "effect";
import {
    Channels,
    Outbox,
    type OutboundMessage,
} from "../../src/core/ports.ts";

/** An Outbox that gives each message to `send` at once, as if it went out. */
export const outboxOf = (
    send: (message: OutboundMessage) => Effect.Effect<void>
) => Layer.succeed(Outbox, { send });

/** An Outbox that records each message in `sent`. */
export const recordingOutbox = (
    sent: Ref.Ref<ReadonlyArray<OutboundMessage>>
) => outboxOf((message) => Ref.update(sent, (all) => [...all, message]));

/** The Source facts: the notes for agents, and every scope still listened to. Only the outbox may send. */
export const sourceFacts = (notes: ReadonlyArray<string> = []) =>
    Layer.succeed(Channels, {
        send: (message) =>
            Effect.die(`a test sent ${message.id} past the outbox`),
        maxChars: () => undefined,
        listening: () => Effect.succeed(true),
        notes,
    });
