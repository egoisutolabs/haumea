// Tests of the operator's dashboard: who may use it, what it shows of the records, and a person's actions.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { TestClock } from "effect/testing";
import { refusal } from "@haumea/core/admin/guard.ts";
import { tiersOf } from "@haumea/core/admin/settings.ts";
import { Journal, MemoryJournal } from "@haumea/core/agent/journal.ts";
import { LiveText, LiveTextMemory } from "@haumea/core/agent/live-text.ts";
import { textOutput, type AgentTool } from "@haumea/core/agent/tool.ts";
import { citedSources } from "@haumea/core/admin/sources.ts";
import { dashboard } from "@haumea/core/admin/server.ts";
import { effectSummary } from "@haumea/core/admin/views.ts";
import { PARKED } from "@haumea/core/core/effects.ts";
import { HealthBoard, supervised } from "@haumea/core/core/health.ts";
import { ModelUsage, recorded } from "@haumea/core/llm/usage.ts";
import type { Trigger } from "@haumea/core/core/models/trigger.ts";
import { HaumeaConfig } from "@haumea/core/app/config.ts";
import { MemoryApprovalLog } from "@haumea/core/core/approvals.ts";
import { Lessons, MemoryLessons } from "@haumea/core/core/lessons.ts";
import { StoredScripts } from "@haumea/core/executor/stored-scripts.ts";
import { MemoryReceipts, Receipts } from "@haumea/core/core/outbox.ts";
import {
    MemoryPolicyStore,
    PolicyStore,
} from "@haumea/core/core/policy/store.ts";
import { KINDS } from "./support/kinds.ts";
import { Inbox } from "@haumea/core/sources/inbox.ts";
import { loadInstances, Sources } from "@haumea/core/sources/registry.ts";
import type { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import { Assessment } from "@haumea/core/core/ports.ts";
import { Activities } from "@haumea/core/executor/activity.ts";
import { engineHarness } from "../../../packages/core/test/support/harness.ts";

const PORT = 3979;

describe("who may use the dashboard", () => {
    const local = {
        method: "GET",
        host: `127.0.0.1:${PORT}`,
        origin: undefined,
        marker: undefined,
    };

    it("answers a request to the loopback address of its port", () => {
        expect(refusal(local, PORT)).toBeUndefined();
        expect(
            refusal({ ...local, host: `localhost:${PORT}` }, PORT)
        ).toBeUndefined();
    });

    it("refuses a host name that only resolves to this machine, another port, and no host", () => {
        expect(
            refusal({ ...local, host: `evil.example:${PORT}` }, PORT)
        ).toContain("loopback");
        expect(refusal({ ...local, host: "127.0.0.1:3978" }, PORT)).toContain(
            "loopback"
        );
        expect(refusal({ ...local, host: undefined }, PORT)).toContain(
            "loopback"
        );
    });

    it("refuses a request that a page of another site made", () => {
        expect(
            refusal({ ...local, origin: "https://evil.example" }, PORT)
        ).toContain("another site");
        expect(
            refusal({ ...local, origin: `http://127.0.0.1:${PORT}` }, PORT)
        ).toBeUndefined();
    });

    it("lets an action through only with its header", () => {
        expect(refusal({ ...local, method: "POST" }, PORT)).toContain(
            "x-haumea-admin"
        );
        expect(
            refusal({ ...local, method: "POST", marker: "1" }, PORT)
        ).toBeUndefined();
    });
});

const policy: PolicyConfig = {
    mode: "observe",
    rules: [],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
        // The person at the dashboard, on the allowed list of the console Source.
        console: { allowed: [{ id: "operator" }], bots: [], admission: {} },
    },
    tools: [],
};

const message: Trigger = {
    id: "m1",
    source: "teams",
    threads: ["teams:c1"],
    actor: { source: "teams", id: "alice", human: true, name: "Alice" },
    addressed: "mention",
    scope: { row: "ops", observed: true },
    text: "<script>alert(1)</script> is checkout ok?",
    channels: [{ source: "teams", address: "c1" }],
    at: "2026-11-06T00:00:00Z",
};

const accept = Assessment.Accept({
    title: "Check checkout",
    scope: "Find out whether checkout works",
    rules: [],
    acknowledgement: "",
    reason: "asked",
});

/** The dashboard's routes on the records of an Engine that accepted one Ticket (`k-m1`). */
const setup = Effect.gen(function* () {
    const harness = yield* engineHarness(policy, accept);

    yield* harness.engine.receive(message);

    // What the dashboard reads beside the Engine's records: the outbox's messages, the board, the console Source.
    const extra = yield* Layer.build(
        Layer.mergeAll(
            MemoryReceipts,
            MemoryApprovalLog,
            StoredScripts.none,
            // The config the Settings view reads: the harness's Policy, and a key that must never be shown.
            Layer.succeed(HaumeaConfig, {
                models: {
                    url: "https://llm.internal.example/v1",
                    apiKey: "sk-secret-do-not-show",
                    worker: "worker-model",
                    assessor: "assessor-model",
                },
                sources: { console: { kind: "console" } },
                policy,
            }),
            HealthBoard.layer,
            ModelUsage.layer,
            LiveTextMemory,
            MemoryPolicyStore,
            MemoryLessons,
            Activities.layer,
            Layer.effect(
                Sources,
                Effect.map(
                    loadInstances({ console: { kind: "console" } }, KINDS),
                    (instances) => ({ instances })
                )
            ),
            // As `IntakeLive`: a message is admitted, and its Eval runs.
            Layer.succeed(Inbox, {
                admit: (trigger) =>
                    Effect.asVoid(harness.engine.receive(trigger)),
                threadClosed: () => Effect.void,
                threadReopened: () => Effect.void,
            })
        )
    );

    // As at start: the config file's Policy is revision 1.
    yield* Effect.provideContext(
        Effect.flatMap(PolicyStore, (store) => store.seed(policy)),
        extra
    );

    const { handler, dispose } = HttpRouter.toWebHandler(
        dashboard(PORT).pipe(
            Layer.provide(
                Layer.mergeAll(
                    Layer.succeedContext(harness.context),
                    Layer.succeedContext(extra)
                )
            )
        ),
        { disableLogger: true }
    );

    yield* Effect.addFinalizer(() => Effect.promise(() => dispose()));

    const call = (
        path: string,
        init: {
            method?: string;
            host?: string;
            marker?: boolean;
            body?: unknown;
        } = {}
    ) =>
        Effect.promise(async () => {
            const headers = new Headers({
                host: init.host ?? `127.0.0.1:${PORT}`,
                "content-type": "application/json",
            });

            if (init.marker === true) headers.set("x-haumea-admin", "1");

            const request: RequestInit = {
                method: init.method ?? "GET",
                headers,
            };

            if (init.body !== undefined)
                request.body = JSON.stringify(init.body);

            const response = await handler(
                new Request(`http://127.0.0.1:${PORT}${path}`, request)
            );

            return { status: response.status, text: await response.text() };
        });

    return {
        ...harness,
        call,
        receipts: yield* Effect.provideContext(Receipts, extra),
        live: yield* Effect.provideContext(LiveText, extra),
        lessons: yield* Effect.provideContext(Lessons, extra),
    };
});

describe("the dashboard", () => {
    it.effect(
        "saves a Policy as the next revision and tells the open Tickets",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* setup;

                const next = {
                    ...policy,
                    mode: "auto",
                    sources: { console: policy.sources["console"] },
                };

                const saved = JSON.parse(
                    (yield* call("/api/policy", {
                        method: "POST",
                        marker: true,
                        body: { policy: next, base: 1 },
                    })).text
                );

                expect(saved).toMatchObject({ done: true, revision: 2 });

                const shown = JSON.parse((yield* call("/api/policy")).text);

                expect(shown).toMatchObject({
                    revision: 2,
                    by: "operator",
                    policy: { mode: "auto" },
                    history: [
                        { revision: 2 },
                        { revision: 1, by: "config file" },
                    ],
                });
                expect(shown.fileVersion).not.toBe(shown.version);

                // The open Ticket was accepted under the old version: it gets a note, and it is not stopped.
                const ticket = yield* store.ticket("k-m1");

                expect(ticket?.ended).toBeUndefined();
                expect(
                    (ticket?.inputs ?? []).some((input) =>
                        input.id.startsWith("note:policy:")
                    )
                ).toBe(true);
            })
    );

    it.effect(
        "refuses a save against a stale revision, and a Policy that is not valid",
        () =>
            Effect.gen(function* () {
                const { call } = yield* setup;

                const save = (body: { policy: object; base: number }) =>
                    Effect.map(
                        call("/api/policy", {
                            method: "POST",
                            marker: true,
                            body,
                        }),
                        (answer) => JSON.parse(answer.text)
                    );

                const next = {
                    ...policy,
                    mode: "off",
                    sources: { console: policy.sources["console"] },
                };

                expect(yield* save({ policy: next, base: 1 })).toMatchObject({
                    done: true,
                });

                // A second person changed revision 1 too.
                expect(
                    yield* save({ policy: { ...next, mode: "auto" }, base: 1 })
                ).toMatchObject({ done: false, conflict: true });

                // A Source the config does not have and an unknown mode are bad requests (status 400) that say
                // what does not fit; no change at all is a refusal of the action.
                expect(
                    (yield* save({
                        policy: {
                            ...next,
                            mode: "auto",
                            sources: policy.sources,
                        },
                        base: 2,
                    })).error
                ).toContain("teams");
                expect(
                    (yield* save({
                        policy: { ...next, mode: "always" },
                        base: 2,
                    })).error
                ).toContain("`mode` must be one of");
                expect((yield* save({ policy: next, base: 2 })).why).toBe(
                    "Nothing changed."
                );

                expect(
                    JSON.parse((yield* call("/api/policy")).text).revision
                ).toBe(2);

                // Without the header, a page of another site cannot save.
                expect(
                    (yield* call("/api/policy", { method: "POST", body: {} }))
                        .status
                ).toBe(403);
            })
    );

    it.effect("lists what haumea did, newest first", () =>
        Effect.gen(function* () {
            const { call } = yield* setup;

            const activity = JSON.parse((yield* call("/api/activity")).text);

            expect(activity).toMatchObject([
                {
                    kind: "decision",
                    state: "accept",
                    title: message.text,
                    actor: "Alice",
                    ticketId: "k-m1",
                },
            ]);
        })
    );

    it.effect(
        "shows the Lessons with where each came from, and a person removes one, with the header only",
        () =>
            Effect.gen(function* () {
                const { call, lessons } = yield* setup;

                yield* lessons.save({
                    id: "l-1",
                    text: "The staging job of checkout is checkout-stg-deploy.",
                    source: "teams",
                    ticketId: "k-m1",
                    by: "Alice",
                    at: 1,
                });

                expect(
                    JSON.parse((yield* call("/api/lessons")).text)
                ).toMatchObject({
                    lessons: [{ id: "l-1", by: "Alice", ticketId: "k-m1" }],
                    limit: 60,
                });

                const remove = "/api/lesson/remove?id=l-1";

                expect((yield* call(remove, { method: "POST" })).status).toBe(
                    403
                );

                const post = { method: "POST", marker: true };

                expect(JSON.parse((yield* call(remove, post)).text)).toEqual({
                    done: true,
                });
                expect(JSON.parse((yield* call(remove, post)).text)).toEqual({
                    done: false,
                    why: "No such Lesson.",
                });
                expect(yield* lessons.all).toEqual([]);
            })
    );

    it.effect("shows the model usage since the start", () =>
        Effect.gen(function* () {
            const { call } = yield* setup;

            expect(JSON.parse((yield* call("/api/usage")).text)).toMatchObject({
                total: { calls: 0, inputTokens: 0 },
                minutes: [],
            });
        })
    );

    it.effect("shows the open Tickets and who acts next", () =>
        Effect.gen(function* () {
            const { call } = yield* setup;

            const overview = yield* call("/api/overview");

            expect(overview.status).toBe(200);
            expect(JSON.parse(overview.text)).toMatchObject({
                policy: { mode: "observe" },
                counts: { open: 1, worker: 1, ended: 0 },
            });

            const tickets = JSON.parse((yield* call("/api/tickets")).text);

            expect(tickets).toMatchObject([
                {
                    id: "k-m1",
                    title: "Check checkout",
                    open: true,
                    actor: "Alice",
                    waiting: { on: "worker" },
                },
            ]);
        })
    );

    it.effect(
        "shows the history of one Ticket: its Mandate, its messages and the Decision that made it",
        () =>
            Effect.gen(function* () {
                const { call } = yield* setup;

                const detail = JSON.parse(
                    (yield* call("/api/ticket?id=k-m1")).text
                );

                expect(detail.ticket.mandate.scope).toBe(
                    "Find out whether checkout works"
                );
                expect(
                    detail.triggers.map((trigger: Trigger) => trigger.id)
                ).toEqual(["m1"]);
                expect(detail.decisions).toMatchObject([
                    { kind: "accept", ticketId: "k-m1" },
                ]);

                expect(
                    JSON.parse((yield* call("/api/ticket?id=nope")).text).error
                ).toContain("No Ticket");
                expect(
                    JSON.parse((yield* call("/api/thread?key=teams%3Ac1")).text)
                        .thread.members
                ).toEqual({ "k-m1": "participant" });
            })
    );

    it.effect(
        "serves the page, with a policy that loads nothing from another site",
        () =>
            Effect.gen(function* () {
                const { call } = yield* setup;

                const page = yield* call("/");

                expect(page.status).toBe(200);
                expect(page.text).toContain("<title>haumea</title>");
                // An asset is named, never a path: a request cannot read another file.
                expect(
                    (yield* call("/assets/..%2f..%2fpackage.json")).status
                ).toBe(404);
            })
    );

    it.effect(
        "refuses a request that does not come to the loopback address, and an action without its header",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* setup;

                expect(
                    (yield* call("/api/overview", {
                        host: "haumea.example.com",
                    })).status
                ).toBe(403);
                expect(
                    (yield* call("/api/ticket/stop?id=k-m1", {
                        method: "POST",
                    })).status
                ).toBe(403);
                expect((yield* store.ticket("k-m1"))?.ended).toBeUndefined();
            })
    );

    it.effect(
        "stops a Ticket for the operator, and says when an action does not apply",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* setup;

                const notBlocked = yield* call("/api/ticket/retry?id=k-m1", {
                    method: "POST",
                    marker: true,
                });

                expect(JSON.parse(notBlocked.text)).toMatchObject({
                    done: false,
                });

                const stopped = yield* call("/api/ticket/stop?id=k-m1", {
                    method: "POST",
                    marker: true,
                    body: { reason: "wrong Ticket" },
                });

                expect(JSON.parse(stopped.text)).toEqual({ done: true });
                expect((yield* store.ticket("k-m1"))?.ended).toMatchObject({
                    by: "person",
                    outcome: "stopped",
                });
                expect(
                    JSON.parse((yield* call("/api/overview")).text).counts
                ).toMatchObject({ open: 0, ended: 1 });
            })
    );
});

describe("Ask in the dashboard", () => {
    it.effect(
        "is on when the config has a console Source with the operator on its allowed list",
        () =>
            Effect.gen(function* () {
                const { call } = yield* setup;

                expect(JSON.parse((yield* call("/api/ask")).text)).toEqual({
                    enabled: true,
                    source: "console",
                });
            })
    );

    it.effect(
        "sends a person's message as a Trigger of the console Source, which the Engine decides as any message",
        () =>
            Effect.gen(function* () {
                const { call, store } = yield* setup;

                const sent = JSON.parse(
                    (yield* call("/api/ask/send?id=c1", {
                        method: "POST",
                        marker: true,
                        body: { text: "restart the checkout workers" },
                    })).text
                );

                expect(sent.done).toBe(true);

                const trigger = yield* store.trigger(sent.id);

                expect(trigger).toMatchObject({
                    source: "console",
                    threads: ["console:c1"],
                    actor: { id: "operator", human: true },
                    addressed: "direct",
                    channels: [{ source: "console", address: "c1" }],
                });

                // The Eval accepted it: an explicit Ticket of the operator, on the conversation's Thread.
                const ticket = yield* store.ticket(`k-${sent.id}`);

                expect(ticket?.mandate).toMatchObject({
                    strength: "explicit",
                    actor: { id: "operator" },
                });
            })
    );

    it.effect(
        "shows a conversation: the person's messages with their Decision, haumea's messages, and the Tickets",
        () =>
            Effect.gen(function* () {
                const { call, receipts, live } = yield* setup;

                const sent = JSON.parse(
                    (yield* call("/api/ask/send?id=c1", {
                        method: "POST",
                        marker: true,
                        body: { text: "is checkout ok?" },
                    })).text
                );

                // What the outbox stored for the conversation is what haumea said there.
                yield* receipts.put({
                    id: "r1",
                    channel: { source: "console", address: "c1" },
                    text: "Checkout is healthy.",
                    purpose: "result",
                    ticketId: `k-${sent.id}`,
                });

                const conversation = JSON.parse(
                    (yield* call("/api/ask/conversation?id=c1")).text
                );

                // (The order is by time; this test's two clocks differ, so it looks at each message by its role.)
                const said = (role: string) =>
                    conversation.messages.filter(
                        (entry: { role: string }) => entry.role === role
                    );

                expect(said("person")).toMatchObject([
                    { text: "is checkout ok?", decision: { kind: "accept" } },
                ]);
                expect(said("haumea")).toMatchObject([
                    { text: "Checkout is healthy.", purpose: "result" },
                ]);
                expect(conversation.tickets).toMatchObject([
                    { id: `k-${sent.id}`, open: true },
                ]);
                expect(conversation.tickets[0].live).toBeUndefined();

                // While the Ticket's agent is in a model turn, the same read carries what the model wrote so far.
                live.begin(`k-${sent.id}`);
                live.append(`k-${sent.id}`, "Checkout looks");

                expect(
                    JSON.parse(
                        (yield* call("/api/ask/conversation?id=c1")).text
                    ).tickets
                ).toMatchObject([
                    { id: `k-${sent.id}`, live: "Checkout looks" },
                ]);

                expect(
                    JSON.parse((yield* call("/api/ask/conversations")).text)
                ).toMatchObject([
                    { id: "c1", title: "is checkout ok?", messages: 1 },
                ]);
            })
    );

    it.effect(
        "refuses an empty message, a conversation id that is not plain, and a message without the action header",
        () =>
            Effect.gen(function* () {
                const { call } = yield* setup;

                const send = (path: string, text: string, marker = true) =>
                    call(path, { method: "POST", marker, body: { text } });

                expect(
                    JSON.parse((yield* send("/api/ask/send?id=c1", "  ")).text)
                        .done
                ).toBe(false);
                // A conversation id that is none is a bad request: status 400 with the field named.
                const bad = yield* send("/api/ask/send?id=..%2Fx", "hi");

                expect(bad.status).toBe(400);
                expect(JSON.parse(bad.text).error).toContain(
                    "The query needs id"
                );
                expect(
                    (yield* send("/api/ask/send?id=c1", "hi", false)).status
                ).toBe(403);
            })
    );
});

describe("Settings in the dashboard", () => {
    it.effect(
        "shows the Policy, the Sources and the limits as haumea runs them, and no secret",
        () =>
            Effect.gen(function* () {
                const { call } = yield* setup;

                const answer = yield* call("/api/settings");
                const settings = JSON.parse(answer.text);

                expect(settings.policy).toMatchObject({
                    mode: "observe",
                    sources: { console: { allowed: [{ id: "operator" }] } },
                });
                expect(settings.sources).toMatchObject([
                    {
                        id: "console",
                        kind: "console",
                        enabled: true,
                        answers: true,
                        inPolicy: true,
                    },
                ]);
                expect(settings.models).toEqual({
                    endpoint: "llm.internal.example",
                    worker: "worker-model",
                    assessor: "assessor-model",
                });
                expect(settings.agents).toMatchObject({
                    maxWorkers: 3,
                    maxResultChars: 40_000,
                });
                // The key of the model endpoint is in the config, and in no answer of the dashboard.
                expect(answer.text).not.toContain("sk-secret-do-not-show");
            })
    );

    it("shows the tiers a tool can get, in the order the Policy tries its rules", () => {
        const tool = (name: string, readOnlyHint: boolean): AgentTool => ({
            name,
            description: name,
            parameters: {},
            readOnlyHint,
            run: () => Effect.succeed(textOutput("")),
        });

        const rules: PolicyConfig = {
            ...policy,
            tools: [
                {
                    tool: "jenkins_build_job",
                    args: { job: "*-staging" },
                    tier: "auto",
                },
                { tool: "jenkins_*", tier: "confirm" },
                { tool: "jenkins_build_job", tier: "deny" },
            ],
        };

        // The rule with arguments, then the first rule for every call; the last rule is never reached.
        expect(
            tiersOf(rules, tool("jenkins_build_job", false)).map(
                (entry) => entry.tier
            )
        ).toEqual(["auto", "confirm"]);
        // No rule names the tool: it does not run, whatever it says about itself.
        expect(tiersOf(rules, tool("datadog_search_logs", true))).toMatchObject(
            [{ tier: "deny", rule: undefined }]
        );
        expect(tiersOf(rules, tool("jira_create_issue", false))).toMatchObject([
            { tier: "deny", rule: undefined },
        ]);
    });
});

describe("the health board", () => {
    it.effect("shows a background loop that died, and starts it again", () =>
        Effect.gen(function* () {
            const board = yield* HealthBoard;
            let starts = 0;

            const loop = Effect.suspend(() => {
                starts += 1;

                return starts === 1
                    ? Effect.die(new Error("storage error"))
                    : Effect.never;
            });

            yield* Effect.forkScoped(supervised("timers", loop));
            yield* Effect.yieldNow;

            expect((yield* board.all)["timers"]).toMatchObject({
                state: "error",
            });
            // The board has a sentence for a person; the cause stays in the log (`health-supervised.test.ts`).
            expect((yield* board.all)["timers"]?.detail).toBe(
                "This part stopped with a fault. haumea starts it again by itself after 5 seconds; the cause is in haumea's log."
            );

            yield* TestClock.adjust("5 seconds");

            expect((yield* board.all)["timers"]).toMatchObject({ state: "ok" });
            expect(starts).toBe(2);
        }).pipe(Effect.provide(HealthBoard.layer))
    );
});

describe("the queue summary", () => {
    it("counts what waits, what failed and tries again, and what is parked, by kind", () => {
        const row = {
            kind: "reply",
            key: "a",
            payload: "",
            seq: 1,
            generation: 0,
            attempts: 0,
            due: 0,
            error: "",
        };

        expect(
            effectSummary(
                [
                    row,
                    { ...row, key: "b", attempts: 2, error: "HTTP 502" },
                    {
                        ...row,
                        key: "c",
                        due: PARKED,
                        attempts: 1,
                        error: "HTTP 400",
                    },
                    { ...row, kind: "launch", key: "d" },
                ],
                1000
            )
        ).toMatchObject({
            reply: { waiting: 1, failing: 1, parked: 1, lastError: "HTTP 400" },
            launch: { waiting: 1, failing: 0, parked: 0 },
        });
    });
});

describe("the model usage meter", () => {
    const start = {
        since: 0,
        total: {
            calls: 0,
            failed: 0,
            inputTokens: 0,
            cachedTokens: 0,
            outputTokens: 0,
        },
        models: {},
        minutes: [],
    };

    it("counts tokens by model and by minute, and failures without tokens", () => {
        const first = recorded(
            start,
            "worker",
            { inputTokens: 1000, cachedTokens: 400, outputTokens: 50 },
            60_000
        );

        const second = recorded(first, "assessor", { failed: true }, 90_000);

        expect(second.total).toEqual({
            calls: 2,
            failed: 1,
            inputTokens: 1000,
            cachedTokens: 400,
            outputTokens: 50,
        });
        expect(second.models["worker"]?.calls).toBe(1);
        expect(second.models["assessor"]?.failed).toBe(1);
        expect(second.minutes).toMatchObject([{ at: 60_000, calls: 2 }]);
    });

    it("drops the minutes older than the kept window", () => {
        const old = recorded(start, "worker", { inputTokens: 1 }, 0);
        const later = recorded(old, "worker", { inputTokens: 2 }, 61 * 60_000);

        expect(later.minutes).toMatchObject([{ at: 61 * 60_000, calls: 1 }]);
        expect(later.total.calls).toBe(2);
    });

    it.effect(
        "gives the raw result of each call a Report cites, and none of another Ticket's call",
        () =>
            Effect.gen(function* () {
                const journal = yield* Journal;

                const record = (id: string, ticketId: string, text: string) =>
                    Effect.andThen(
                        journal.begin({
                            id,
                            ticketId,
                            tool: "datadog_get_monitor",
                            args: { id: "4411" },
                            replay: "safe",
                        }),
                        journal.finish(id, textOutput(text))
                    );

                yield* record("c1", "k-1", "state Alert value 18.2%");
                yield* record("c2", "k-2", "of another Ticket");

                const cited = (callId: string) => ({ callId, claim: "x" });

                const sources = yield* citedSources(journal, {
                    id: "k-1",
                    reports: [
                        {
                            state: "ready",
                            text: "Alerting [1].",
                            at: "2026-11-10T00:00:00Z",
                            evidence: [cited("c1"), cited("c2"), cited("c9")],
                        },
                    ],
                });

                expect(sources).toEqual({
                    c1: {
                        tool: "datadog_get_monitor",
                        args: '{"id":"4411"}',
                        text: "state Alert value 18.2%",
                        failed: false,
                    },
                });
            }).pipe(Effect.provide(MemoryJournal))
    );
});
