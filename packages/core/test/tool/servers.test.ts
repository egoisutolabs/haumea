// Tests of what a tool server started as a child gets from haumea's environment, and of its connection.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { TestClock } from "effect/testing";
import {
    connection,
    NotConnected,
    RECONNECT_AFTER,
} from "../../src/tools/connection.ts";
import { childEnv } from "../../src/tools/mcp.ts";

describe("a child tool server's environment", () => {
    it("gets what a program needs to run, and no secret that the config does not name", () => {
        const env = childEnv(
            {
                PATH: "/usr/bin",
                HOME: "/home/haumea",
                HTTPS_PROXY: "http://proxy:3128",
                LLM_API_KEY: "sk-model",
                GITHUB_WEBHOOK_SECRET: "hook",
                DD_API_KEY: "dd-own",
            },
            { DD_API_KEY: "dd-for-this-server", PATH: "/opt/tools/bin" }
        );

        expect(env).toEqual({
            // The config's value goes over the inherited one.
            PATH: "/opt/tools/bin",
            HOME: "/home/haumea",
            HTTPS_PROXY: "http://proxy:3128",
            DD_API_KEY: "dd-for-this-server",
        });
    });
});

describe("a tool server's connection", () => {
    /** A server that can be down, and whose connections can break. */
    const server = Effect.gen(function* () {
        const up = yield* Ref.make(true);
        const opens = yield* Ref.make(0);
        const closes = yield* Ref.make(0);
        const reports = yield* Ref.make<ReadonlyArray<string>>([]);

        const link = yield* connection({
            server: "builds",
            open: Effect.gen(function* () {
                if (!(yield* Ref.get(up))) return yield* Effect.fail("refused");

                yield* Effect.addFinalizer(() =>
                    Ref.update(closes, (n) => n + 1)
                );

                return yield* Ref.updateAndGet(opens, (n) => n + 1);
            }),
            broken: (error: string) => error === "pipe closed",
            reason: (error) => error,
            report: (state, detail) =>
                Ref.update(reports, (all) => [...all, `${state}: ${detail}`]),
        });

        return { up, opens, closes, reports, link };
    });

    it.effect(
        "opens again after it broke, without running the cut call a second time",
        () =>
            Effect.gen(function* () {
                const { opens, closes, reports, link } = yield* server;
                const calls = yield* Ref.make(0);

                expect(
                    yield* link.use((client) => Effect.succeed(client))
                ).toBe(1);

                // The child process ends during a call: the caller gets the failure, one time.
                const cut = yield* link
                    .use(() =>
                        Ref.update(calls, (n) => n + 1).pipe(
                            Effect.andThen(Effect.fail("pipe closed"))
                        )
                    )
                    .pipe(Effect.flip);

                expect(cut).toBe("pipe closed");
                expect(yield* Ref.get(calls)).toBe(1);
                expect(yield* Ref.get(closes)).toBe(1);

                // The next call gets a new connection.
                expect(
                    yield* link.use((client) => Effect.succeed(client))
                ).toBe(2);
                expect(yield* Ref.get(opens)).toBe(2);
                expect(yield* Ref.get(reports)).toEqual([
                    "ok: connected",
                    "degraded: the connection broke: pipe closed",
                    "ok: connected",
                ]);

                // A failure of the tool itself leaves the connection as it is.
                yield* link
                    .use(() => Effect.fail("no such job"))
                    .pipe(Effect.flip);
                expect(yield* Ref.get(closes)).toBe(1);
            })
    );

    it.effect(
        "fails calls at once while the server is down, and tries again after a wait",
        () =>
            Effect.gen(function* () {
                const { up, opens, reports, link } = yield* server;

                yield* Ref.set(up, false);

                const first = yield* link
                    .use(() => Effect.succeed("ran"))
                    .pipe(Effect.flip);

                expect(first).toBeInstanceOf(NotConnected);
                expect(String(first)).toContain(
                    "The tool server builds is not connected"
                );

                // The server is back, but the wait is not over: no new try yet.
                yield* Ref.set(up, true);
                yield* link.use(() => Effect.succeed("ran")).pipe(Effect.flip);
                expect(yield* Ref.get(opens)).toBe(0);

                yield* TestClock.adjust(RECONNECT_AFTER);
                expect(yield* link.use(() => Effect.succeed("ran"))).toBe(
                    "ran"
                );
                expect((yield* Ref.get(reports)).at(-1)).toBe("ok: connected");
            })
    );
});
