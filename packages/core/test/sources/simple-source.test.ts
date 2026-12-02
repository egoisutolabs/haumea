// A Source of plain functions: what `receive` may answer, what the sender is told, and what `send` gets.
import { createHmac } from "node:crypto";
import { Effect, type Schema } from "effect";
import { describe, expect, it } from "vitest";
import type { Api, SourceFields } from "../../src/plugin.ts";
import { MAX_BODY_BYTES } from "../../src/sources/body.ts";
import {
    loadPlugin,
    postSource,
    sendSource,
    sourceInstance,
    run,
} from "../../src/testing.ts";

type Chat = SourceFields<Record<string, never>>;

const secret = "sign-key-1234";

const signature = (raw: string) =>
    createHmac("sha256", secret).update(raw).digest("hex");

/** A kind that checks a signature over the exact body, with the parts a test names. */
const kindOf = async (parts: (haumea: Api) => Partial<Chat>, secrets = {}) => {
    const plugin = await run(
        loadPlugin(
            (haumea) =>
                haumea.source({
                    kind: "chat",
                    description: "A chat.",
                    settings: haumea.Schema.Struct({}),
                    verify: haumea.hmac({
                        algorithm: "sha256",
                        secret,
                        payload: (request) => request.rawBody,
                        signature: (request) => request.headers["x-signature"],
                    }),
                    ...parts(haumea),
                }),
            { secrets }
        )
    );

    const [kind] = plugin.sources;

    if (kind === undefined) throw new Error("Missing Source");

    return kind;
};

const post = async (
    parts: (haumea: Api) => Partial<Chat>,
    rawBody: string,
    headers: Record<string, string> = { "x-signature": signature(rawBody) }
) =>
    run(
        postSource(await kindOf(parts), {}, undefined, {
            id: "team",
            rawBody,
            headers,
        })
    );

describe("who sent a request", () => {
    it("checks the signature over the exact bytes of the body, not over its JSON", async () => {
        const seen: Array<string> = [];

        const parts = (): Partial<Chat> => ({
            receive: (_body, _settings, request) =>
                Effect.sync(() => {
                    seen.push(request.rawBody);

                    return undefined;
                }),
        });

        const spaced = '{ "thread":  "c1",\n "text": "héllo ☃" }';

        expect((await post(parts, spaced)).status).toBe(202);
        expect(seen).toEqual([spaced]);
        // The same JSON value in other bytes is another body.
        expect(
            (
                await post(parts, JSON.stringify(JSON.parse(spaced)), {
                    "x-signature": signature(spaced),
                })
            ).status
        ).toBe(401);
    });

    it("answers 401 with a reason in general words, and never calls receive", async () => {
        let called = false;

        const parts = (): Partial<Chat> => ({
            receive: () =>
                Effect.sync(() => {
                    called = true;

                    return { thread: "c1", text: "hi" };
                }),
        });

        const refused = await post(parts, "{}", {
            "x-signature": signature("other"),
        });

        expect(refused).toMatchObject({
            status: 401,
            body: { error: "The signature does not match." },
            admitted: [],
        });
        expect((await post(parts, "{}", {})).body).toEqual({
            error: "The request has no signature.",
        });
        expect(JSON.stringify(refused.body)).not.toContain(secret);
        expect(called).toBe(false);
    });

    it("takes a kind's own check, removes the plugin's secret from its reason, and treats false as a refusal", async () => {
        const token = "tok-SUPERSECRET-123";

        const own = await kindOf(
            () => ({
                verify: (request) =>
                    Effect.promise(
                        async () =>
                            request.headers["x-key"] === "open" ||
                            `Expected ${token}.`
                    ),
                receive: () => Effect.succeed({ thread: "c1", text: "hi" }),
            }),
            { TEAM_TOKEN: token }
        );

        expect(
            (
                await run(
                    postSource(own, {}, {}, { headers: { "x-key": "open" } })
                )
            ).status
        ).toBe(202);
        expect((await run(postSource(own, {}, {}))).body).toEqual({
            error: "Expected [redacted:env:TEAM_TOKEN].",
        });

        const never = await kindOf(() => ({
            verify: () => Effect.succeed(false),
            receive: () => Effect.succeed({ thread: "c1", text: "hi" }),
        }));

        expect(await run(postSource(never, {}, {}))).toMatchObject({
            status: 401,
            body: {
                error: "The request did not carry the right secret.",
            },
        });
    });

    it("refuses a request when the kind's check throws, and tells the sender nothing of the cause", async () => {
        const broken = await kindOf(() => ({
            verify: () =>
                Effect.sync(() => {
                    throw new Error("no key for tenant 7");
                }),
            receive: () => Effect.succeed({ thread: "c1", text: "hi" }),
        }));

        expect(await run(postSource(broken, {}, {}))).toMatchObject({
            status: 401,
            body: {
                error: "The request did not carry the right secret.",
            },
            admitted: [],
        });
    });

    it("keeps the shared secret of a kind without verify, and tells what is wrong", async () => {
        const plugin = await run(
            loadPlugin((haumea) =>
                haumea.source({
                    kind: "relay",
                    description: "A relay.",
                    settings: haumea.Schema.Struct({
                        secret: haumea.Schema.String,
                    }),
                    secret: (settings) => settings.secret,
                    receive: () => Effect.succeed({ thread: "c1", text: "hi" }),
                })
            )
        );

        const [kind] = plugin.sources;

        if (kind === undefined) throw new Error("Missing Source");

        expect(
            await run(postSource(kind, { secret: "s3cret" }, {}))
        ).toMatchObject({
            status: 401,
            body: {
                error: "The header x-haumea-token is missing or does not match.",
            },
        });
        expect(
            (
                await run(
                    postSource(
                        kind,
                        { secret: "s3cret" },
                        {},
                        { headers: { "x-haumea-token": "s3cret" } }
                    )
                )
            ).admitted
        ).toHaveLength(1);
        await expect(run(postSource(kind, { secret: "" }, {}))).rejects.toThrow(
            "has no secret"
        );
    });
});

describe("what receive may answer", () => {
    it("answers a provider's challenge with the kind's own response and admits nothing", async () => {
        const parts = (): Partial<Chat> => ({
            receive: (_body, _settings, request) =>
                Effect.sync(() =>
                    request.query["plain"] === "1"
                        ? {
                              respond: {
                                  status: 200,
                                  body: "abc",
                                  headers: { "x-chat": "yes" },
                              },
                          }
                        : {
                              respond: {
                                  status: 200,
                                  body: { challenge: "abc" },
                              },
                          }
                ),
        });

        expect(await post(parts, "{}")).toMatchObject({
            status: 200,
            body: { challenge: "abc" },
            admitted: [],
            closed: [],
        });

        const plain = await run(
            postSource(await kindOf(parts), {}, undefined, {
                rawBody: "{}",
                path: "/sources/test?plain=1",
                headers: { "x-signature": signature("{}") },
            })
        );

        expect(plain.body).toBe("abc");
        expect(plain.headers["x-chat"]).toBe("yes");
    });

    it("reports a thread that closed and one that came back, under the instance's id", async () => {
        const closed = await post(
            () => ({ receive: () => Effect.sync(() => ({ closed: "c1/t1" })) }),
            "{}"
        );

        expect(closed).toMatchObject({
            status: 202,
            admitted: [],
            reopened: [],
        });
        expect(closed.closed).toEqual([
            {
                threadKey: "team:c1/t1",
                outcome: "closed",
                at: expect.any(String),
            },
        ]);

        const merged = await post(
            () => ({
                receive: () =>
                    Effect.sync(() => ({ closed: "c1/t1", outcome: "merged" })),
            }),
            "{}"
        );

        expect(merged.closed[0]?.outcome).toBe("merged");
        expect(
            (
                await post(
                    () => ({
                        receive: () =>
                            Effect.sync(() => ({ reopened: "c1/t1" })),
                    }),
                    "{}"
                )
            ).reopened
        ).toEqual(["team:c1/t1"]);
    });

    it("admits a click on a button as an approval answer from the conversation it came from", async () => {
        const result = await post(
            () => ({
                receive: () =>
                    Effect.sync(() => ({
                        approval: { id: "T1:call-1", verdict: "deny" },
                        actor: { id: "U1", name: "Ana" },
                        thread: "c1/t1",
                    })),
            }),
            "{}"
        );

        expect(result.approvals).toEqual([
            {
                id: "T1:call-1",
                verdict: "deny",
                actor: { source: "team", id: "U1", human: true, name: "Ana" },
            },
        ]);
        expect(result.admitted[0]).toMatchObject({
            approval: { approvalId: "T1:call-1", verdict: "deny" },
            channels: [{ source: "team", address: "c1/t1" }],
            threads: ["team:c1/t1"],
            scope: { observed: false },
        });
        expect(result.admitted[0]?.addressed).toBeUndefined();
    });

    it("stores every answer of a batch, each event with its own id", async () => {
        const batch = [
            { thread: "c1", text: "one" },
            { id: "e2", thread: "c1", text: "two" },
            { closed: "c9" },
        ];

        for (const receive of [() => Effect.succeed(batch)]) {
            const result = await post(() => ({ receive }), '{"batch":true}');

            expect(result.status).toBe(202);
            expect(result.admitted.map((trigger) => trigger.text)).toEqual([
                "one",
                "two",
            ]);
            expect(result.admitted[0]?.id).toMatch(
                /^team:body-[0-9a-f]{32}-0$/
            );
            expect(result.admitted[1]?.id).toBe("team:e2");
            expect(result.closed).toHaveLength(1);
        }
    });

    it("tells channels from direct chats with the kind's rows, and refuses a row the kind did not name", async () => {
        const parts = (): Partial<Chat> => ({
            rows: { channels: { observed: true }, direct: { observed: false } },
            receive: (body) =>
                Effect.sync(
                    () =>
                        // SAFETY: the test sends this form.
                        body as { thread: string; text: string; row: string }
                ),
            send: () => Effect.void,
        });

        const event = (fields: Readonly<Record<string, Schema.Json>>) =>
            JSON.stringify({ thread: "c1", text: "hi", ...fields });

        expect(
            (await post(parts, event({ row: "channels" }))).admitted[0]?.scope
        ).toEqual({
            row: "channels",
            observed: true,
        });
        expect(
            (await post(parts, event({ row: "direct", addressed: "direct" })))
                .admitted[0]
        ).toMatchObject({
            scope: { row: "direct", observed: false },
            addressed: "direct",
        });
        expect(
            (await post(parts, event({ row: "channels", observed: false })))
                .admitted[0]?.scope.observed
        ).toBe(false);
        expect(await post(parts, event({ row: "groups" }))).toMatchObject({
            status: 400,
            admitted: [],
            body: {
                error: expect.stringContaining(
                    '`row` is "groups", which is not a row of this kind. The rows are: channels, direct.'
                ),
            },
        });

        const view = await run(sourceInstance(await kindOf(parts), {}, "team"));

        expect(view.scope("channels")).toEqual({
            listened: true,
            observed: true,
        });
        expect(view.scope("direct")).toEqual({
            listened: true,
            observed: false,
        });
        expect(view.scope("groups")).toEqual({
            listened: false,
            observed: false,
        });
    });

    it("keeps the earlier default without rows: every row is listened to, and an unaddressed event is observed", async () => {
        const result = await post(
            () => ({
                receive: () =>
                    Effect.sync(() => ({ thread: "c1", text: "hi" })),
            }),
            "{}"
        );

        expect(result.admitted[0]?.scope).toEqual({
            row: "events",
            observed: true,
        });
        expect(
            (await run(sourceInstance(await kindOf(() => ({})), {}))).scope(
                "anything"
            )
        ).toEqual({ listened: true, observed: true });
    });

    it("admits nothing of a wrong answer and names the field in plain words", async () => {
        const wrong = async (answer: Schema.Json) =>
            // SAFETY: the test gives answers that the types refuse.
            post(
                () => ({ receive: () => Effect.sync(() => answer as never) }),
                "{}"
            );

        const cases: ReadonlyArray<readonly [Schema.Json, string]> = [
            [{ text: "no thread" }, "`thread` is missing."],
            [
                { thread: "c1", text: "hi", adressed: "mention" },
                "`adressed` is not a field",
            ],
            [
                [{ thread: "c1", text: "ok" }, { closed: 7 }],
                "in answer [1], `closed` is not valid",
            ],
            [
                {
                    approval: { id: "a", verdict: "maybe" },
                    actor: { id: "U1" },
                    thread: "c1",
                },
                "`approval.verdict`",
            ],
            [
                { approval: { id: "a", verdict: "deny" }, actor: { id: "U1" } },
                "`thread` is missing.",
            ],
            [{ respond: { status: 99 } }, "`respond.status`"],
        ];

        for (const [answer, words] of cases) {
            const result = await wrong(answer);

            expect(result).toMatchObject({
                status: 400,
                admitted: [],
                closed: [],
            });
            expect(JSON.stringify(result.body)).toContain(words);
            expect(JSON.stringify(result.body)).toContain("chat Source team");
        }
    });

    it("answers 400 for a receive that throws, with its words, and for a JSON body that is not JSON", async () => {
        const thrown = await post(
            () => ({
                receive: () =>
                    Effect.sync(() => {
                        throw new Error("no such user");
                    }),
            }),
            "{}"
        );

        expect(thrown).toMatchObject({
            status: 400,
            body: {
                error: "The chat Source team failed on a request: no such user",
            },
        });

        const parts = (): Partial<Chat> => ({
            receive: (body, _settings, request) =>
                Effect.sync(() =>
                    body === undefined
                        ? { thread: "form", text: request.rawBody }
                        : undefined
                ),
        });

        expect(await post(parts, "{not json")).toMatchObject({
            status: 400,
            body: { error: "The body is not JSON." },
        });

        // A form is not JSON, and is no fault: the kind reads the raw body.
        const form = await post(parts, "payload=1", {
            "x-signature": signature("payload=1"),
            "content-type": "application/x-www-form-urlencoded",
        });

        expect(form.admitted[0]?.text).toBe("payload=1");
        expect(form.admitted[0]?.id).toMatch(/^team:body-[0-9a-f]{32}$/);
    });

    it("answers 413 with its own sentence for a body over the size limit, and reads none of it", async () => {
        let received = 0;

        const huge = await post(
            () => ({
                receive: () =>
                    Effect.sync(() => {
                        received++;

                        return undefined;
                    }),
            }),
            JSON.stringify({ text: "x".repeat(MAX_BODY_BYTES + 10) })
        );

        expect(huge).toMatchObject({
            status: 413,
            body: { error: "The body is larger than 5 MB." },
        });
        expect(received).toBe(0);
        expect(huge.admitted).toEqual([]);
    });
});

describe("the route and the bound thread", () => {
    it("receives on the kind's own path and methods", async () => {
        const kind = await kindOf(() => ({
            verify: () => Effect.succeed(true),
            route: { path: "/chat/<id>/events", methods: ["GET", "POST"] },
            receive: (_body, _settings, request) =>
                Effect.sync(() =>
                    request.method === "GET"
                        ? {
                              respond: {
                                  status: 200,
                                  body: request.query["challenge"] ?? "",
                              },
                          }
                        : { thread: "c1", text: "hi" }
                ),
        }));

        expect((await run(sourceInstance(kind, {}, "team"))).route).toBe(
            "/chat/team/events"
        );
        expect(
            await run(
                postSource(kind, {}, undefined, {
                    id: "team",
                    method: "GET",
                    path: "/chat/team/events?challenge=xyz",
                })
            )
        ).toMatchObject({ status: 200, body: "xyz" });
        expect(
            (await run(postSource(kind, {}, {}, { id: "team" }))).admitted
        ).toHaveLength(1);
        expect(
            (
                await run(
                    postSource(
                        kind,
                        {},
                        {},
                        { id: "team", path: "/sources/team" }
                    )
                )
            ).status
        ).toBe(404);
    });

    it("binds the thread that the kind names, for its own events only", async () => {
        const kind = await kindOf(() => ({
            receive: () =>
                Effect.sync(() => ({
                    id: "e1",
                    thread: "c1/t1",
                    text: "hi",
                    row: "channels",
                })),
            binds: (event) =>
                event.row === "channels" ? event.thread : undefined,
            notes: "Threads are <channel>/<thread>.",
        }));

        const raw = "{}";

        const { admitted } = await run(
            postSource(kind, {}, undefined, {
                id: "team",
                rawBody: raw,
                headers: { "x-signature": signature(raw) },
            })
        );

        const [trigger] = admitted;

        if (trigger === undefined) throw new Error("Expected a Trigger.");

        const view = await run(sourceInstance(kind, {}, "team"));

        expect(view.binds(trigger)).toBe("team:c1/t1");
        expect(view.binds({ ...trigger, source: "other" })).toBeUndefined();
        expect(
            view.binds({
                ...trigger,
                scope: { row: "direct", observed: false },
            })
        ).toBeUndefined();
        expect(view.notes).toBe("Threads are <channel>/<thread>.");
        expect(view.buttons).toBe(false);
    });
});

describe("a send", () => {
    const channel = { source: "team", address: "c1/t1" };

    it("gets the approval to draw buttons for, and a key that is the same for every attempt", async () => {
        const sent: Array<object> = [];

        const kind = await kindOf(() => ({
            buttons: true,
            send: (message) => Effect.succeed(void sent.push(message)),
        }));

        const approval = {
            id: "T1:call-1:0",
            channel,
            text: "Approval needed.",
            purpose: "approval",
            approvalId: "T1:call-1",
        } as const;

        expect(await run(sendSource(kind, {}, approval))).toEqual({
            success: true,
        });
        expect(await run(sendSource(kind, {}, approval))).toEqual({
            success: true,
        });
        expect(sent).toEqual([
            {
                id: "T1:call-1:0",
                address: "c1/t1",
                text: "Approval needed.",
                purpose: "approval",
                idempotencyKey: "T1:call-1:0",
                approval: { id: "T1:call-1" },
            },
            expect.objectContaining({ idempotencyKey: "T1:call-1:0" }),
        ]);
        expect((await run(sourceInstance(kind, {}))).buttons).toBe(true);
    });

    it("gets the text instruction on a kind without buttons, and never more than maxChars", async () => {
        const sent: Array<{ id: string; text: string }> = [];

        const kind = await kindOf(() => ({
            maxChars: 300,
            send: (message) => Effect.succeed(void sent.push(message)),
        }));

        await run(
            sendSource(
                kind,
                {},
                {
                    id: "a1",
                    channel,
                    text: "x".repeat(400),
                    purpose: "approval",
                    approvalId: "T1:call-1",
                }
            )
        );

        expect(sent[0]?.text).toHaveLength(300);
        expect(sent[0]?.text).toMatch(
            /x…\n\nReply `approve T1:call-1` or `deny T1:call-1`\.$/
        );

        sent.length = 0;
        await run(
            sendSource(
                kind,
                {},
                {
                    id: "r1",
                    channel,
                    text: "word ".repeat(200),
                    purpose: "result",
                }
            )
        );

        expect(sent.length).toBeGreaterThan(1);
        expect(sent.every((part) => part.text.length <= 300)).toBe(true);
        expect(sent.map((part) => part.id).slice(0, 2)).toEqual([
            "r1",
            "r1:part:2",
        ]);
        expect(sent[0]?.text).toMatch(/\(part 1 of \d+\)$/);
    });

    it("reports a failure that will never work apart from one that may work later", async () => {
        const token = "tok-SUPERSECRET-123";

        const message = {
            id: "m1",
            channel,
            text: "hi",
            purpose: "result",
        } as const;

        const gone = await kindOf(
            () => ({
                send: () =>
                    Effect.promise(async () => ({
                        retry: false,
                        reason: `Channel deleted (${token}).`,
                    })),
            }),
            { TEAM_TOKEN: token }
        );

        expect(await run(sendSource(gone, {}, message))).toEqual({
            success: false,
            retry: false,
            error: expect.stringContaining(
                "Channel deleted ([redacted:env:TEAM_TOKEN])."
            ),
        });

        const down = await kindOf(() => ({
            send: () =>
                Effect.promise(async () => {
                    throw new Error("503");
                }),
        }));

        const failed = await run(sendSource(down, {}, message));

        expect(failed).toMatchObject({
            success: false,
            error: expect.stringContaining("503"),
        });
        expect(failed).not.toHaveProperty("retry");
    });
});

describe("a definition that cannot work", () => {
    /** A field of a definition that the types refuse: a value, or a function. */
    type Wrong = Readonly<Record<string, Schema.Json | (() => Schema.Json)>>;

    const load = (parts: Wrong) =>
        run(
            loadPlugin((haumea) =>
                haumea.source({
                    kind: "chat",
                    description: "A chat.",
                    settings: haumea.anySettings,
                    // SAFETY: the test gives fields that the types refuse.
                    ...(parts as object),
                })
            )
        );

    it.each([
        [{ verfy: () => true }, "`verfy` is not a field"],
        [{ rows: { channels: { observd: true } } }, "`rows.channels.observd`"],
        [{ route: { methods: ["FETCH"] } }, "`route.methods[0]`"],
        [{ buttons: true }, "`buttons` is true and there is no `send`"],
        [{ binds: () => "c1" }, "`binds` is given and there is no `receive`"],
        [{ maxChars: 0 }, "`maxChars`"],
        [{ rows: {} }, "`rows` is empty"],
    ])("stops the load for %j", async (parts, words) => {
        await expect(load(parts)).rejects.toThrow(words);
        await expect(load(parts)).rejects.toThrow(
            'The Source kind "chat" of `haumea.source({ ... })` cannot be used'
        );
    });
});

describe("an answer of receive with a field haumea does not know", () => {
    const typo = async (answer: Schema.Json) => {
        const kind = await kindOf(() => ({
            verify: () => Effect.succeed(true),
            // SAFETY: the test gives an answer that the types refuse.
            receive: () => Effect.succeed(answer as never),
        }));

        return run(postSource(kind, {}, {}));
    };

    it("is refused with the field and the fields that exist, and stores nothing", async () => {
        const result = await typo({
            thread: "c1",
            text: "hi",
            adressed: "mention",
        });

        expect(result.status).toBe(400);
        expect(result.admitted).toEqual([]);
        expect(result.body).toEqual({
            error: "The chat Source test answered something haumea cannot use from `receive`: `adressed` is not a field. The fields are: id, thread, text, actor, addressed, row, observed, signal, meta, replyTo.",
        });
    });

    it("names the fields of the form the answer has, for each form", async () => {
        expect(
            JSON.stringify((await typo({ closed: "c1", reason: "x" })).body)
        ).toContain(
            "`reason` is not a field. The fields are: closed, outcome."
        );
        expect(
            JSON.stringify(
                (
                    await typo({
                        approval: { id: "a", verdict: "deny", by: "U1" },
                        actor: { id: "U1" },
                        thread: "c1",
                    })
                ).body
            )
        ).toContain(
            "`approval.by` is not a field of `approval`. The fields are: id, verdict."
        );
    });

    it("gives a test the host's warning too, so that a check of the status alone still shows the cause", async () => {
        const result = await typo({ thread: "c1", text: "hi", adressed: "x" });

        expect(result.warnings).toEqual([
            "The chat Source test answered something haumea cannot use from `receive`: `adressed` is not a field. The fields are: id, thread, text, actor, addressed, row, observed, signal, meta, replyTo.",
        ]);

        // A request that worked has no warning.
        expect(
            (
                await run(
                    postSource(
                        await kindOf(() => ({
                            verify: () => Effect.succeed(true),
                            receive: () =>
                                Effect.succeed({ thread: "c1", text: "hi" }),
                        })),
                        {},
                        {}
                    )
                )
            ).warnings
        ).toEqual([]);
    });
});
