// Tests of what an operator sees when a model endpoint is down: the health board, the two probe routes, and the
// sentence in the activity list.
import { createServer, type Server } from "node:http";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter } from "effect/http";
import { decisionEntry, NOT_JUDGED } from "../src/admin/activity.ts";
import { HealthBoard } from "../src/core/health.ts";
import { Health, probeOf } from "../src/health-route.ts";
import { Llm } from "../src/llm.ts";
import {
    modelBoardName,
    modelFault,
    reportStartCheck,
} from "../src/llm/health.ts";
import { ModelUsage } from "../src/llm/usage.ts";

const ANSWER = {
    id: "chatcmpl-1",
    object: "chat.completion",
    created: 1,
    model: "any",
    choices: [
        {
            index: 0,
            message: { role: "assistant", content: "pong" },
            finish_reason: "stop",
        },
    ],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
};

const portOf = (server: Server): number =>
    Schema.decodeUnknownSync(Schema.Struct({ port: Schema.Number }))(
        server.address()
    ).port;

/** An endpoint that answers `status.code` to each request: a test changes it to break and repair the endpoint. */
const endpoint = (status: { code: number }) =>
    Effect.acquireRelease(
        Effect.callback<string>((resume) => {
            const server = createServer((request, response) => {
                request.resume();
                request.on("end", () => {
                    response.writeHead(status.code, {
                        "content-type": "application/json",
                    });
                    response.end(
                        JSON.stringify(
                            status.code === 200
                                ? ANSWER
                                : { error: { message: "sk-test is wrong" } }
                        )
                    );
                });
            });

            server.listen(0, "127.0.0.1", () => {
                resume(
                    Effect.sync(() => {
                        // The test closes it by the address: the release finds it through the port.
                        servers.set(portOf(server), server);

                        return `http://127.0.0.1:${portOf(server)}/v1`;
                    })
                );
            });
        }),
        (url) =>
            Effect.sync(() => servers.get(Number(new URL(url).port))?.close())
    );

const servers = new Map<number, Server>();

/** The model service with a health board, on `url`. */
const started = (url: string) =>
    Effect.gen(function* () {
        const context = yield* Layer.build(
            Llm.layer({
                url,
                apiKey: "sk-test",
                worker: "worker-model",
                assessor: "judge-model",
            }).pipe(
                Layer.provideMerge(
                    Layer.mergeAll(ModelUsage.layer, HealthBoard.layer)
                )
            )
        );

        return {
            llm: yield* Llm.pipe(Effect.provideContext(context)),
            board: yield* HealthBoard.pipe(Effect.provideContext(context)),
        };
    });

const asked = (model: Llm["Service"]["assessor"]) =>
    model.generateText({ prompt: "ping" }).pipe(Effect.result);

describe("a model endpoint that is down", () => {
    it.live("lists each model role on the board before the first request", () =>
        Effect.gen(function* () {
            const { board } = yield* started("http://127.0.0.1:9/v1");

            expect(yield* board.all).toMatchObject({
                "model: worker": { state: "ok" },
                "model: assessor": { state: "ok" },
            });
        })
    );

    it.live(
        "turns the role degraded with the address and what to do when nothing answers",
        () =>
            Effect.gen(function* () {
                const { llm, board } = yield* started("http://127.0.0.1:9/v1");

                yield* asked(llm.assessor);

                const entry = (yield* board.all)[modelBoardName("assessor")];

                expect(entry?.state).toBe("degraded");
                expect(entry?.detail).toContain(
                    "The model endpoint http://127.0.0.1:9 did not answer."
                );
                expect(entry?.detail).toContain("models.url");
                expect(entry?.detail).not.toMatch(/AiError|TransportError/);
                // The other role made no request: its entry does not change.
                expect((yield* board.all)["model: worker"]?.state).toBe("ok");
            })
    );

    it.live(
        "says that the key was refused, that the model is not known, and turns ok with the next answer",
        () =>
            Effect.gen(function* () {
                const status = { code: 401 };
                const url = yield* endpoint(status);
                const { llm, board } = yield* started(url);
                const origin = new URL(url).origin;

                const detail = Effect.map(
                    board.all,
                    (all) => all[modelBoardName("assessor")]
                );

                yield* asked(llm.assessor);
                expect(yield* detail).toMatchObject({
                    state: "degraded",
                    detail: expect.stringContaining(
                        `The model endpoint ${origin} refused the key (401).`
                    ),
                });
                // The endpoint's own words, which may hold the key, are not on the board.
                expect((yield* detail)?.detail).not.toContain("sk-test");

                status.code = 404;
                yield* asked(llm.assessor);
                expect((yield* detail)?.detail).toContain(
                    `The model endpoint ${origin} does not know the model judge-model (404).`
                );

                status.code = 200;
                yield* asked(llm.assessor);
                expect(yield* detail).toMatchObject({
                    state: "ok",
                    detail: "answers",
                });
            })
    );

    it.live("names the address of a network failure by itself", () =>
        Effect.gen(function* () {
            const { llm } = yield* started("http://127.0.0.1:9/v1");

            const failed = yield* llm.worker
                .generateText({ prompt: "ping" })
                .pipe(Effect.flip);

            // The assessor has no endpoint settings: the sentence comes from the failure alone.
            expect(modelFault(failed)).toMatchObject({
                cause: "The model endpoint http://127.0.0.1:9 did not answer.",
                endpoint: true,
            });
        })
    );
});

describe("the probe routes", () => {
    const entry = (state: "ok" | "degraded" | "error") => ({
        state,
        detail: "The model endpoint http://secret-host did not answer.",
        since: 1,
    });

    const answered = async (
        path: string,
        report: ReadonlyArray<readonly [string, "ok" | "degraded" | "error"]>
    ) => {
        const reported = Layer.effectDiscard(
            Effect.gen(function* () {
                const board = yield* HealthBoard;

                for (const [name, state] of report)
                    yield* board.report(name, state, entry(state).detail);
            })
        );

        const { handler, dispose } = HttpRouter.toWebHandler(
            Layer.mergeAll(Health, reported).pipe(
                Layer.provideMerge(HealthBoard.layer)
            ),
            { disableLogger: true }
        );

        const response = await handler(new Request(`http://haumea${path}`));
        const text = await response.text();

        await dispose();

        return { status: response.status, text };
    };

    it("keeps a dead model out of the liveness answer's status, and names it", async () => {
        expect(
            await answered("/health", [["model: assessor", "degraded"]])
        ).toEqual({ status: 200, text: "degraded: model: assessor" });
    });

    it("answers 503 on /ready while a model does not answer, with the part's name and no detail", async () => {
        const { status, text } = await answered("/ready", [
            ["intake", "ok"],
            ["model: assessor", "degraded"],
        ]);

        expect(status).toBe(503);
        expect(JSON.parse(text)).toMatchObject({
            ready: false,
            state: "degraded",
            failed: [],
            degraded: ["model: assessor"],
        });
        expect(text).not.toContain("secret-host");
    });

    it("stays ready while only a tool server is down, and when all is well", async () => {
        expect(
            (await answered("/ready", [["tools: builds", "degraded"]])).status
        ).toBe(200);

        const well = await answered("/ready", [["intake", "ok"]]);

        expect(well.status).toBe(200);
        expect(JSON.parse(well.text)).toMatchObject({
            ready: true,
            state: "ok",
            failed: [],
            degraded: [],
        });
    });

    it("answers 503 on both routes while a part of haumea itself does not run", async () => {
        expect((await answered("/health", [["effects", "error"]])).status).toBe(
            503
        );
        expect((await answered("/ready", [["effects", "error"]])).status).toBe(
            503
        );
    });

    it("counts a degraded model as what blocks work, and a degraded tool server as not", () => {
        expect(
            probeOf({
                "model: worker": entry("degraded"),
                "tools: builds": entry("degraded"),
                intake: entry("ok"),
            })
        ).toEqual({
            failed: [],
            degraded: ["model: worker", "tools: builds"],
            blocking: ["model: worker"],
        });
    });
});

describe("the activity entry of a message that was not judged", () => {
    const decision = (reason: string) =>
        decisionEntry(
            {
                id: "d1",
                triggerId: "t1",
                threadKey: "ci:build",
                kind: "unavailable",
                reason,
                policyVersion: "p1",
                at: "2026-12-01T10:00:00.000Z",
            },
            undefined
        );

    it("shows the cause as a sentence, and says that the message is not judged again", () => {
        expect(
            decision("The model endpoint http://127.0.0.1:9 did not answer.")
                .text
        ).toBe(
            `The model endpoint http://127.0.0.1:9 did not answer. ${NOT_JUDGED}`
        );
    });

    it("names the message, so that a person can have it judged again", () => {
        expect(decision("The model did not answer.").triggerId).toBe("t1");
    });

    it("removes the error class names from a record of an older version", () => {
        const text = decision(
            "AssessorError: effect/ai/AiError/AiError: OpenAiClient.createResponse: TransportError: A network error occurred. (POST http://127.0.0.1:9/v1/chat/completions)"
        ).text;

        expect(text).not.toMatch(/AssessorError|AiError|TransportError/);
        expect(text).toContain("A network error occurred.");
    });
});

describe("the check of a model at the start", () => {
    it.effect(
        "shows a model that did not answer as degraded before any request, so that haumea is not ready",
        () =>
            Effect.gen(function* () {
                const board = yield* HealthBoard;

                yield* reportStartCheck("worker", undefined);
                yield* reportStartCheck(
                    "assessor",
                    "The model endpoint http://127.0.0.1:1 does not answer."
                );

                const all = yield* board.all;

                expect(all[modelBoardName("worker")]).toMatchObject({
                    state: "ok",
                    detail: "answered the check at the start; no request yet",
                });
                expect(all[modelBoardName("assessor")]).toMatchObject({
                    state: "degraded",
                    detail: "The model endpoint http://127.0.0.1:1 does not answer.",
                });
                expect(probeOf(all).blocking).toEqual(["model: assessor"]);
            }).pipe(Effect.provide(HealthBoard.layer))
    );
});
