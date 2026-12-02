// Owns Source failure witnesses at the sender, receipt and outbox log boundaries.
import { Effect, Layer, Logger } from "effect";
import { FetchHttpClient } from "effect/http";
import { expect, it } from "vitest";
import {
    ChannelError,
    Channels,
    type OutboundMessage,
} from "../../src/core/ports.ts";
import {
    MemoryReceipts,
    Receipts,
    ReplyDelivery,
} from "../../src/core/outbox.ts";
import { SourceChannels, Sources } from "../../src/sources/registry.ts";
import { configured } from "../support/plugin/redact.ts";

const secret = "abc12";

const message: OutboundMessage = {
    id: "m1",
    channel: { source: "private", address: "room" },
    text: "Hello",
    purpose: "result",
};

it.each(["simple", "generic"])(
    "redacts a %s Source failure before receipts and logs",
    async (kind) => {
        const [plugin] = await configured(
            (h) =>
                h.plugin({
                    sources: [
                        kind === "simple"
                            ? h.source({
                                  kind: "private",
                                  description: "Private",
                                  settings: h.anySettings,
                                  send: () =>
                                      Effect.promise(async () => {
                                          await fetch(secret);
                                      }),
                              })
                            : h.defineSource({
                                  kind: "private",
                                  description: "Private",
                                  settings: h.anySettings,
                                  make: () => ({
                                      notes: "Private",
                                      scope: () => ({
                                          listened: true,
                                          observed: true,
                                      }),
                                      channel: Effect.succeed({
                                          buttons: false,
                                          maxChars: 4000,
                                          send: () =>
                                              Effect.fail(
                                                  new ChannelError({
                                                      channel: message.channel,
                                                      message: `offline ${secret}`,
                                                  })
                                              ),
                                      }),
                                  }),
                              }),
                    ],
                }),
            secret
        );

        const instance = await Effect.runPromise(
            plugin!.sources[0]!.load("private", {})
        );

        const logs: string[] = [];

        const channels = SourceChannels.pipe(
            Layer.provide(
                Layer.succeed(Sources, {
                    instances: [{ ...instance, enabled: true }],
                })
            )
        );

        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const transport = yield* Channels;
                    const receipts = yield* Receipts;
                    const delivery = yield* ReplyDelivery;
                    const failure = yield* Effect.flip(transport.send(message));
                    expect(failure.message).not.toContain(secret);
                    expect(failure.message).toContain(
                        "[redacted:env:PRIVATE_ENDPOINT]"
                    );
                    yield* receipts.put(message);

                    for (let attempt = 0; attempt < 12; attempt++)
                        yield* delivery
                            .run("", message.id, attempt)
                            .pipe(Effect.ignore);
                    const stuck = yield* receipts.stuck;
                    expect(stuck[0]?.state).toBe("abandoned");
                    expect(JSON.stringify(stuck)).not.toContain(secret);
                    expect(logs.join(" ")).toContain(
                        "outbox gave up a message"
                    );
                    expect(logs.join(" ")).not.toContain(secret);
                }).pipe(
                    Effect.provide(
                        ReplyDelivery.layer.pipe(
                            Layer.provideMerge(
                                Layer.merge(channels, MemoryReceipts)
                            ),
                            Layer.provide(FetchHttpClient.layer)
                        )
                    ),
                    Effect.provide(
                        Logger.layer([
                            Logger.make((event) => {
                                logs.push(JSON.stringify(event.message));
                            }),
                        ])
                    )
                )
            )
        );
    }
);
