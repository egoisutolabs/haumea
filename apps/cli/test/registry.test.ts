// Tests of the Source registry, the webhook kind, and approvals by text on channels without buttons.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Ref, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { approvalFromText } from "@haumea/core/core/approvals.ts";
import { Channels, type OutboundMessage } from "@haumea/core/core/ports.ts";
import { KINDS } from "./support/kinds.ts";
import { defineSource, listensToAll } from "@haumea/core/sources/kind.ts";
import {
    approvalInstruction,
    loadInstances,
    SourceChannels,
    Sources,
} from "@haumea/core/sources/registry.ts";
import { bodyId, fill, lookup, sameSecret } from "@haumea/core/plugin";
import { eventTrigger } from "@haumea/webhook";

describe("registry", () => {
    it.effect("refuses an unknown kind, and names the known kinds", () =>
        Effect.gen(function* () {
            const result = yield* loadInstances(
                { chat: { kind: "slack" } },
                KINDS
            ).pipe(Effect.result);

            expect(JSON.stringify(result)).toContain(
                'unknown kind \\"slack\\". Known kinds: teams, datadog, webhook'
            );
        })
    );

    it.effect("refuses settings that the kind does not know", () =>
        Effect.gen(function* () {
            const result = yield* loadInstances(
                {
                    alerts: {
                        kind: "datadog",
                        settings: { secret: "s", colour: "red" },
                    },
                },
                KINDS
            ).pipe(Effect.result);

            expect(JSON.stringify(result)).toContain(
                "settings of datadog Source alerts are not valid"
            );
        })
    );

    it.effect(
        "refuses two enabled Sources that receive on one route path, and names both",
        () =>
            Effect.gen(function* () {
                const pair = (enabled: boolean) =>
                    loadInstances(
                        {
                            alerts: {
                                kind: "datadog",
                                settings: { secret: "s", path: "/hooks" },
                            },
                            deploys: {
                                kind: "datadog",
                                enabled,
                                settings: { secret: "s", path: "hooks" },
                            },
                        },
                        KINDS
                    ).pipe(Effect.result);

                expect(JSON.stringify(yield* pair(true))).toContain(
                    "alerts and deploys both receive on the path /hooks"
                );
                // One that is turned off takes no path.
                expect((yield* pair(false))._tag).toBe("Success");
            })
    );

    it.effect(
        "reports listening only for an enabled Source whose scope rule accepts the row",
        () =>
            Effect.gen(function* () {
                const instances = yield* loadInstances(
                    {
                        alerts: { kind: "datadog", settings: { secret: "s" } },
                        old: {
                            kind: "datadog",
                            enabled: false,
                            settings: { secret: "s" },
                        },
                    },
                    KINDS
                );

                const channels = yield* Channels.pipe(
                    Effect.provide(
                        SourceChannels.pipe(
                            Layer.provide(
                                Layer.mergeAll(
                                    Layer.succeed(Sources, { instances }),
                                    FetchHttpClient.layer
                                )
                            )
                        )
                    )
                );

                expect(yield* channels.listening("alerts", "monitors")).toBe(
                    true
                );
                expect(yield* channels.listening("alerts", "chat")).toBe(false);
                expect(yield* channels.listening("old", "monitors")).toBe(
                    false
                );
                expect(yield* channels.listening("gone", "monitors")).toBe(
                    false
                );
                expect(channels.notes.join(" ")).toContain(
                    '"alerts:monitor:<monitor id>"'
                );
            })
    );

    it.effect(
        "adds a text instruction to an approval on a channel without buttons, and fails for a Source that is off",
        () =>
            Effect.gen(function* () {
                const sent = yield* Ref.make<ReadonlyArray<OutboundMessage>>(
                    []
                );

                // A kind with a plain-text channel, as a chat without buttons has.
                const PlainKind = defineSource({
                    kind: "plain",
                    description: "test",
                    settings: Schema.Struct({}),
                    make: () => ({
                        channel: Effect.succeed({
                            send: (message) =>
                                Ref.update(sent, (all) => [...all, message]),
                            buttons: false,
                            maxChars: 1_000,
                        }),
                        scope: listensToAll,
                        notes: "plain",
                    }),
                });

                const instances = yield* loadInstances(
                    { chat: { kind: "plain" } },
                    [PlainKind]
                );

                const channels = yield* Channels.pipe(
                    Effect.provide(
                        SourceChannels.pipe(
                            Layer.provide(
                                Layer.mergeAll(
                                    Layer.succeed(Sources, { instances }),
                                    FetchHttpClient.layer
                                )
                            )
                        )
                    )
                );

                const approval: OutboundMessage = {
                    id: "a1",
                    channel: { source: "chat", address: "room" },
                    text: "Approval needed.",
                    purpose: "approval",
                    ticketId: "k-1",
                    approvalId: "k-1:c1",
                };

                yield* channels.send(approval);

                expect((yield* Ref.get(sent))[0]?.text).toBe(
                    `Approval needed.\n\n${approvalInstruction("k-1:c1")}`
                );

                // The outbox cuts a longer text to the limit of the message's Source.
                expect(channels.maxChars("chat")).toBe(1_000);
                expect(channels.maxChars("nowhere")).toBeUndefined();

                const off = yield* channels
                    .send({
                        ...approval,
                        channel: { source: "nowhere", address: "x" },
                    })
                    .pipe(Effect.result);

                expect(JSON.stringify(off)).toContain(
                    "is off, or has no channel"
                );
            })
    );
});

describe("webhook kind", () => {
    it("takes only the configured secret, and nothing when the secret is empty", () => {
        expect(sameSecret("s3cret", "s3cret")).toBe(true);
        expect(sameSecret("s3cre", "s3cret")).toBe(false);
        expect(sameSecret("", "")).toBe(false);
    });

    const body = {
        job: { name: "api-build" },
        build: { number: 412, status: "FAILURE", url: "https://ci/412" },
        pull_request: { number: 88 },
        commits: [{ id: "abc" }],
    };

    const instance = {
        id: "jenkins",
        settings: {
            secret: "s",
            id: "{job.name}-{build.number}",
            thread: "{job.name}",
            text: "{job.name} #{build.number}: {build.status}",
            meta: { pr: "{pull_request.number}", url: "{build.url}" },
            notify: { source: "ops", address: "room" },
        },
    };

    it("reads fields by path, with arrays, and reads a missing field as empty", () => {
        expect(lookup(body, "build.number")).toBe("412");
        expect(lookup(body, "commits.0.id")).toBe("abc");
        expect(lookup(body, "nope.deeper")).toBe("");
        expect(fill("{job.name}/{build.status}", body)).toBe(
            "api-build/FAILURE"
        );
    });

    it("maps an event to a senderless Trigger with meta, an id, and the notify Channel", () => {
        const trigger = eventTrigger(
            body,
            instance,
            "2026-11-06T00:00:00Z",
            "fallback"
        );

        expect(trigger.id).toBe("jenkins:api-build-412");
        expect(trigger.threads).toEqual(["jenkins:api-build"]);
        expect(trigger.text).toBe("api-build #412: FAILURE");
        expect(trigger.actor).toEqual({
            source: "jenkins",
            id: "",
            human: false,
            name: "jenkins",
        });
        expect(trigger.meta).toEqual({ pr: "88", url: "https://ci/412" });
        expect(trigger.channels).toEqual([{ source: "ops", address: "room" }]);
        expect(trigger.scope).toEqual({ row: "events", observed: true });
    });
});

describe("approvals by text", () => {
    it("reads approve and deny with an id, and nothing else", () => {
        expect(approvalFromText("approve k-1:c1")).toEqual({
            approvalId: "k-1:c1",
            verdict: "approve",
        });
        expect(approvalFromText("  DENY k-1:c1 ")).toEqual({
            approvalId: "k-1:c1",
            verdict: "deny",
        });
        expect(approvalFromText("please approve k-1:c1")).toBeUndefined();
        expect(approvalFromText("approve")).toBeUndefined();
    });

    describe("webhook event identity", () => {
        it("gives a redelivered body the same id, and another body another id", () => {
            const body = { build: { id: "77", status: "FAILURE" } };

            expect(bodyId(body)).toBe(
                bodyId({ build: { id: "77", status: "FAILURE" } })
            );
            expect(bodyId(body)).not.toBe(
                bodyId({ build: { id: "78", status: "FAILURE" } })
            );
        });
    });
});
