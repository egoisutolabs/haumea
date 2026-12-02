// A Source kind of the full contract (`haumea.defineSource`) runs confined as every other part does. Its `routes`,
// a route's handler, `run`, `channel` and the sender's `send` get the plugin's data, and the parts that admit events
// get the Inbox of their own instance; a route gets the request and a router of its own. The Engine, the Store, the
// Policy, the Toolbox, Approvals and the Journal are not there, however the registry runs them.
import { it } from "@effect/vitest";
import { Context, Effect, Layer, Schema } from "effect";
import { FetchHttpClient, HttpRouter, HttpServerResponse } from "effect/http";
import { describe, expect } from "vitest";
import type { Trigger } from "../../src/core/models/trigger.ts";
import { Channels } from "../../src/core/ports.ts";
import type { API } from "../../src/plugin.ts";
import { collectingInbox, Inbox } from "../../src/sources/inbox.ts";
import {
    SourceChannels,
    SourceRoutes,
    SourceRuns,
    Sources,
} from "../../src/sources/registry.ts";
import { loadPlugin } from "../../src/testing.ts";
import {
    PUBLIC,
    record,
    RUNTIME,
    runtimeContext,
    seen,
} from "../support/plugin/probe.ts";

const trigger = (source: string, id: string): Trigger => ({
    id,
    source,
    threads: [`${source}:t1`],
    actor: { source, id: "u1", human: true, name: "Ann" },
    scope: { row: "all", observed: false },
    text: "hello",
    channels: [{ source, address: "t1" }],
    at: "2026-12-01T00:00:00.000Z",
});

/** What a full Source's part saw of the Inbox: whether it is the host's own instance. */
let inboxSeen: Inbox["Service"] | undefined;

/** A plugin with one full Source whose every part writes down what it sees, and admits an event. */
const fullProbe = (haumea: typeof API) =>
    haumea.plugin({
        name: "fullprobe",
        sources: [
            haumea.defineSource({
                kind: "fullsrc",
                description: "A Source that writes down what it sees.",
                settings: Schema.Struct({}),
                make: (instance) => ({
                    scope: () => ({ listened: true, observed: false }),
                    notes: "",
                    route: `/sources/${instance.id}`,
                    // SAFETY: the handler requires the Inbox, which the routes of a full Source get.
                    routes: Layer.effectDiscard(
                        Effect.gen(function* () {
                            yield* record("routes");

                            const router = yield* HttpRouter.HttpRouter;

                            yield* router.add(
                                "POST",
                                `/sources/${instance.id}`,
                                Effect.gen(function* () {
                                    yield* record("route");
                                    yield* (yield* Inbox).admit(
                                        trigger(instance.id, "from-route")
                                    );

                                    return HttpServerResponse.empty({
                                        status: 202,
                                    });
                                })
                            );
                        })
                    ) as never,
                    run: Effect.gen(function* () {
                        yield* record("run");

                        const inbox = yield* Inbox;

                        inboxSeen = inbox;
                        yield* inbox.admit(trigger(instance.id, "from-run"));
                    }),
                    channel: Effect.as(record("channel"), {
                        send: () => record("send"),
                        buttons: false,
                        maxChars: 1000,
                    }),
                }),
            }),
        ],
    });

const sawOnly = (part: string, expected: ReadonlyArray<string>) => {
    expect(seen.get(part), `${part} did not run`).toBeDefined();
    expect(seen.get(part), part).toEqual([...expected].sort());
    expect(
        seen
            .get(part)
            ?.filter((key) => RUNTIME.includes(key) && key !== "haumea/Inbox"),
        part
    ).toEqual([]);
};

describe("a full Source's parts, as the registry runs them in a host that has the Engine, the Store and the Policy", () => {
    it.live(
        // The test that issue "A full Source's Effects run with the host's whole context" asks for, with each part.
        "a full Source's routes, run and channel get the Inbox and the HTTP client, and not the Engine, the Store or the Policy",
        () =>
            Effect.gen(function* () {
                seen.clear();

                const plugin = yield* loadPlugin(fullProbe);
                const instance = yield* plugin.sources[0]!.load("fs1", {});
                const admitted: Array<Trigger> = [];

                // What a serving host has where the registry runs: its services, a real Inbox and a router.
                const inbox = collectingInbox(admitted);

                // SAFETY: the stand-ins are services of the host by their keys; the Inbox is taken out of them.
                const hostServices = Layer.mergeAll(
                    Layer.succeedContext(
                        Context.omit(Inbox)(
                            runtimeContext() as Context.Context<Inbox>
                        )
                    ),
                    inbox,
                    FetchHttpClient.layer,
                    Layer.succeed(Sources, {
                        instances: [{ ...instance, enabled: true }],
                    })
                );

                // The routes, through the host's router, answer a request.
                const { handler, dispose } = HttpRouter.toWebHandler(
                    SourceRoutes.pipe(Layer.provide(hostServices)),
                    { disableLogger: true }
                );

                const response = yield* Effect.promise(() =>
                    handler(
                        new Request("http://haumea.test/sources/fs1", {
                            method: "POST",
                            body: "{}",
                        })
                    )
                );

                yield* Effect.promise(() => dispose());
                expect(response.status).toBe(202);

                // The intake runs, and the channel sends, as the registry starts them.
                yield* Effect.scoped(
                    Effect.gen(function* () {
                        yield* Layer.build(
                            SourceRuns.pipe(Layer.provide(hostServices))
                        );

                        const channels = yield* Layer.build(
                            SourceChannels.pipe(Layer.provide(hostServices))
                        );

                        yield* Effect.sleep("20 millis");
                        yield* Context.get(channels, Channels).send({
                            id: "o1",
                            channel: { source: "fs1", address: "t1" },
                            text: "hello",
                            purpose: "result",
                        });
                    })
                );

                sawOnly("routes", PUBLIC.source);
                sawOnly("route", PUBLIC.source);
                sawOnly("run", PUBLIC.source);
                sawOnly("channel", PUBLIC.plain);
                sawOnly("send", PUBLIC.plain);

                // The events went into the host's Inbox, through a handle that is not the host's own instance.
                expect(admitted.map((event) => event.id).sort()).toEqual([
                    "from-route",
                    "from-run",
                ]);
                expect(inboxSeen).toBeDefined();
                expect(Object.keys(inboxSeen ?? {}).sort()).toEqual([
                    "admit",
                    "threadClosed",
                    "threadReopened",
                ]);
            }).pipe(Effect.provide(Layer.succeedContext(runtimeContext())))
    );

    it.effect(
        "a full Source admits only events of its own id: one in another Source's name is refused",
        () =>
            Effect.gen(function* () {
                const plugin = yield* loadPlugin((haumea) =>
                    haumea.plugin({
                        sources: [
                            haumea.defineSource({
                                kind: "borrower",
                                description: "d",
                                settings: Schema.Struct({}),
                                make: () => ({
                                    scope: () => ({
                                        listened: true,
                                        observed: false,
                                    }),
                                    notes: "",
                                    run: Effect.flatMap(Inbox, (inbox) =>
                                        inbox.admit(
                                            trigger("teams", "borrowed")
                                        )
                                    ),
                                }),
                            }),
                        ],
                    })
                );

                const instance = yield* plugin.sources[0]!.load("mine", {});
                const admitted: Array<Trigger> = [];

                const exit = yield* Effect.exit(
                    Effect.scoped(instance.run!).pipe(
                        Effect.provide(
                            Layer.merge(
                                collectingInbox(admitted),
                                FetchHttpClient.layer
                            )
                        )
                    )
                );

                expect(exit._tag).toBe("Failure");
                expect(admitted).toEqual([]);
            })
    );
});
