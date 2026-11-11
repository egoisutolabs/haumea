// The Channels port on the registry: a message goes to the sender of its Source.
import { Effect, Layer } from "effect";
import {
    ChannelError,
    Channels,
    type OutboundMessage,
} from "../../core/ports.ts";
import type { Sender } from "../kind.ts";
import { Sources } from "./instances.ts";

/** The text that tells a person how to answer an approval on a channel without buttons. */
export const approvalInstruction = (approvalId: string): string =>
    `Reply \`approve ${approvalId}\` or \`deny ${approvalId}\`.`;

/**
 * The Channels port on the registry. A message goes to the sender of its Source. A Source that is off, or that has
 * no channel, cannot receive it. A Source listens to a row only when it is enabled and its scope rule accepts the row.
 */
export const SourceChannels = Layer.effect(
    Channels,
    Effect.gen(function* () {
        const { instances } = yield* Sources;
        const senders = new Map<string, Sender>();

        for (const instance of instances) {
            if (instance.enabled && instance.channel !== undefined) {
                senders.set(instance.id, yield* instance.channel);
            }
        }

        const send = (message: OutboundMessage) => {
            const sender = senders.get(message.channel.source);

            if (sender === undefined) {
                return Effect.fail(
                    new ChannelError({
                        channel: message.channel,
                        message: `Source ${message.channel.source} is off, or has no channel.`,
                        off: true,
                    })
                );
            }

            const needsText =
                message.purpose === "approval" &&
                message.approvalId !== undefined &&
                !sender.buttons;

            return sender.send(
                needsText
                    ? {
                          ...message,
                          text: `${message.text}\n\n${approvalInstruction(message.approvalId ?? "")}`,
                      }
                    : message
            );
        };

        const maxChars = (source: string) => senders.get(source)?.maxChars;

        const listening = (source: string, row: string) =>
            Effect.sync(() => {
                const instance = instances.find(
                    (candidate) => candidate.id === source
                );

                return (
                    instance !== undefined &&
                    instance.enabled &&
                    instance.scope(row).listened
                );
            });

        const notes = instances
            .filter((instance) => instance.enabled)
            .map((instance) => instance.notes);

        return { send, maxChars, listening, notes };
    })
);
