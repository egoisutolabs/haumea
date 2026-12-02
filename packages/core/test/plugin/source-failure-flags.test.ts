// Owns preservation of Source retry decisions while redacting their reasons.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { ChannelError, type OutboundMessage } from "../../src/core/ports.ts";
import { redactSender } from "../../src/sources/registry.ts";
import { pluginRedactor } from "../../src/plugins/redact.ts";

const message: OutboundMessage = {
    id: "m1",
    channel: { source: "private", address: "room" },
    text: "Hello",
    purpose: "result",
};

const redact = pluginRedactor([{ name: "TOKEN", value: "abc12" }]);

it.each(["off", "rejected"] as const)(
    "keeps the %s decision and its safe reason",
    async (flag) => {
        const sender = redactSender(
            {
                buttons: true,
                maxChars: 100,
                send: () =>
                    Effect.fail(
                        new ChannelError({
                            channel: message.channel,
                            message: "failure abc12",
                            [flag]: true,
                        })
                    ),
            },
            redact
        );

        const error = await Effect.runPromise(
            Effect.flip(sender.send(message))
        );

        expect(error[flag]).toBe(true);
        expect(error.message).toBe("failure [redacted:env:TOKEN]");
        expect(error.channel).toEqual(message.channel);
        expect(sender.buttons).toBe(true);
        expect(sender.maxChars).toBe(100);
    }
);
