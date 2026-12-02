// Owns the write side of a simple Source: the message as plain values for `send`, and what a failed or
// refused send means to the outbox.
import { Effect } from "effect";
import { ChannelError } from "../../core/ports.ts";
import type { Sender, SourceInstance } from "../../sources/kind.ts";
import { ran } from "../work.ts";
import { PluginRedactor } from "../redact.ts";
import type { PluginMessage, SimpleSource } from "./definition.ts";

/** The most characters of one message of a kind that names no `maxChars`. */
export const DEFAULT_MAX_CHARS = 4000;

/**
 * The sender of a kind with `send`. A send that fails is a failure that the outbox tries again. A send that
 * answers `{ retry: false, reason }` is a refusal: the outbox parks the message with the reason and does not try
 * it again by itself, as for a message that a provider refused.
 */
export const sender = <S>(
    source: SimpleSource<S>,
    instance: SourceInstance<S>,
    send: NonNullable<SimpleSource<S>["send"]>
): Sender => ({
    send: (message) =>
        Effect.flatMap(PluginRedactor, (redact) => {
            const base: PluginMessage = {
                id: message.id,
                address: message.channel.address,
                text: message.text,
                purpose: message.purpose,
                // The id of a receipt is the same for every attempt of its message.
                idempotencyKey: message.id,
            };

            const plain: PluginMessage =
                message.approvalId === undefined
                    ? base
                    : {
                          ...base,
                          approval: {
                              id: message.approvalId,
                              ...message.approval,
                          },
                      };

            return ran(() => send(plain, instance.settings)).pipe(
                Effect.mapError(
                    (failure) =>
                        new ChannelError({
                            channel: message.channel,
                            message: redact(String(failure.cause)),
                        })
                ),
                Effect.flatMap((answer) =>
                    answer?.retry === false
                        ? Effect.fail(
                              new ChannelError({
                                  channel: message.channel,
                                  message: redact(
                                      String(answer.reason ?? "") ||
                                          "The Source said that this message can never be sent."
                                  ),
                                  rejected: true,
                              })
                          )
                        : Effect.void
                )
            );
        }),
    buttons: source.buttons ?? false,
    maxChars: source.maxChars ?? DEFAULT_MAX_CHARS,
});
