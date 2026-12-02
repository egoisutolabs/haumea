// The Effect testing kit runs in the test's own fiber, also for a whole Ticket and for a Source: a deadline passes
// on the test's clock, a fake Layer takes the place of a plugin's service in a full Ticket run, and a Source's
// sender and route reach the provider through the test's HTTP client. (That a route reads the test's clock is
// shown by the Chatter example, whose signature check refuses a request the clock has moved away from.)
import { it } from "@effect/vitest";
import { Context, type Duration, Effect, Fiber, Layer, Schema } from "effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import { TestClock } from "effect/testing";
import { describe, expect } from "vitest";
import {
    type Plugin,
    loadPlugin,
    postSource,
    runTicket,
    sendSource,
} from "../../src/testing.ts";

class Rota extends Context.Service<
    Rota,
    { readonly onCall: (team: string) => Effect.Effect<string> }
>()("test/Rota") {}

const rota: Plugin = (haumea) =>
    haumea.plugin({
        name: "rota",
        // The real client: a test that reaches it has failed.
        layer: Layer.succeed(Rota, {
            onCall: () => Effect.die(new Error("the real rota was asked")),
        }),
        tools: [
            haumea.tool({
                name: "rota_on_call",
                description: "Who is on call.",
                parameters: Schema.Struct({ team: Schema.String }),
                readOnly: true,
                run: ({ team }) =>
                    Effect.flatMap(Rota, (service) => service.onCall(team)),
            }),
            haumea.tool({
                name: "rota_page",
                description: "Page the person on call. It never answers.",
                parameters: Schema.Struct({}),
                timeoutSeconds: 5,
                run: () => Effect.never,
            }),
        ],
    });

/** Move the test's clock until the fiber is done, letting the promises of the harness settle between steps. */
const passing = <A, E>(
    fiber: Fiber.Fiber<A, E>,
    step: Duration.Input = "500 millis"
) =>
    Effect.gen(function* () {
        while (fiber.pollUnsafe() === undefined) {
            yield* TestClock.adjust(step);
            yield* Effect.promise(
                () => new Promise<void>((resolve) => setImmediate(resolve))
            );
        }

        return yield* Fiber.join(fiber);
    });

describe("runTicket, in the test's fiber", () => {
    it.effect(
        "puts a fake Layer in place of the plugin's service for a whole Ticket",
        () =>
            Effect.gen(function* () {
                const asked: Array<string> = [];

                const run = yield* Effect.forkChild(
                    runTicket({
                        plugin: rota,
                        policy: {
                            tools: [{ tool: "rota_on_call", tier: "read" }],
                        },
                        layer: Layer.succeed(Rota, {
                            onCall: (team) =>
                                Effect.sync(() => {
                                    asked.push(team);

                                    return `${team}: Ana`;
                                }),
                        }),
                        turns: [
                            {
                                calls: [
                                    {
                                        id: "c1",
                                        tool: "rota_on_call",
                                        args: { team: "payments" },
                                    },
                                ],
                            },
                            {
                                report: {
                                    state: "ready",
                                    text: "Ana is on call [1].",
                                    evidence: [
                                        {
                                            call_id: "c1",
                                            claim: "who is on call",
                                            quote: "payments: Ana",
                                        },
                                    ],
                                },
                            },
                        ],
                    })
                );

                const done = yield* passing(run, "5 millis");

                expect(asked).toEqual(["payments"]);
                expect(done.calls[0]?.output?.text).toBe("payments: Ana");
                expect(done.report?.state).toBe("ready");
            })
    );

    it.effect(
        "passes a tool's deadline on the test's clock: five seconds of the tool, none on the wall",
        () =>
            Effect.gen(function* () {
                const started = Date.now();

                const run = yield* Effect.forkChild(
                    runTicket({
                        plugin: rota,
                        policy: {
                            tools: [{ tool: "rota_page", tier: "auto" }],
                        },
                        timeoutMs: 60_000,
                        turns: [
                            {
                                calls: [
                                    { id: "c1", tool: "rota_page", args: {} },
                                ],
                            },
                            {
                                report: {
                                    state: "blocked",
                                    text: "The page did not answer.",
                                },
                            },
                        ],
                    })
                );

                const done = yield* passing(run);

                expect(done.calls[0]?.output).toMatchObject({
                    isError: true,
                    unknownOutcome: true,
                    text: "rota_page did not answer in time. Deadline passed after 5 seconds; its outcome is unknown",
                });
                // The Journal has the call's times on the same clock: the deadline is its duration.
                expect(done.journal.intents[0]?.at).toBeDefined();
                expect(done.journal.outcomes[0]?.output.unknownOutcome).toBe(
                    true
                );
                expect(done.report?.state).toBe("blocked");
                expect(Date.now() - started).toBeLessThan(4_000);
            })
    );
});

const chat: Plugin = (haumea) =>
    haumea.plugin({
        name: "chat",
        sources: [
            haumea.source({
                kind: "chat",
                description: "A chat.",
                settings: haumea.anySettings,
                secret: (settings) => String(settings["secret"]),
                // The event's text comes from the provider, through the host's HTTP client.
                receive: () =>
                    Effect.gen(function* () {
                        const http = yield* HttpClient.HttpClient;

                        const answer = yield* http.get(
                            "https://chat.example/last"
                        );

                        return { thread: "c1", text: yield* answer.text };
                    }).pipe(Effect.orDie),
                send: (message) =>
                    Effect.gen(function* () {
                        const http = yield* HttpClient.HttpClient;

                        yield* http.get(
                            `https://chat.example/post?to=${message.address}`
                        );
                    }).pipe(Effect.orDie),
            }),
        ],
    });

/** An HTTP client that answers every request with `text`, and keeps the URLs it was asked for. */
const fakeHttp = (text: string) => {
    const urls: Array<string> = [];

    const client = HttpClient.make((request) =>
        Effect.sync(() => {
            urls.push(request.url);

            return HttpClientResponse.fromWeb(request, new Response(text));
        })
    );

    return { urls, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

describe("postSource and sendSource, in the test's fiber", () => {
    it.effect(
        "send a message through the test's HTTP client, and no other",
        () => {
            const http = fakeHttp("ok");

            return Effect.gen(function* () {
                const [kind] = (yield* loadPlugin(chat)).sources;

                if (kind === undefined) throw new Error("no kind");

                expect(
                    yield* sendSource(
                        kind,
                        { secret: "s" },
                        {
                            id: "m1",
                            channel: { source: "team", address: "c1" },
                            text: "hello",
                            purpose: "result",
                        }
                    )
                ).toEqual({ success: true });
                expect(http.urls).toEqual(["https://chat.example/post?to=c1"]);
            }).pipe(Effect.provide(http.layer));
        }
    );

    it.effect("run a route with the test's HTTP client", () => {
        const http = fakeHttp("from the provider");

        return Effect.gen(function* () {
            const [kind] = (yield* loadPlugin(chat)).sources;

            if (kind === undefined) throw new Error("no kind");

            const answer = yield* postSource(
                kind,
                { secret: "s" },
                {},
                { headers: { "x-haumea-token": "s" } }
            );

            expect(answer.status).toBe(202);
            expect(answer.admitted[0]?.text).toBe("from the provider");
            expect(http.urls).toEqual(["https://chat.example/last"]);
        }).pipe(Effect.provide(http.layer));
    });
});
