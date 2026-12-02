// The Effect retry inside one deadline, with the test's clock: no real wait, and the deadline is passed by
// moving time.
import { it } from "@effect/vitest";
import {
    callTool,
    fakeHttp,
    loadPlugin,
    passingTime,
} from "@haumea/core/testing";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";

const file = new URL("./flaky-upstream.ts", import.meta.url);

/** Answer each request with the next status; a status of 0 is a network failure. */
const answering = (...statuses: Array<number>) =>
    fakeHttp(() => {
        const status = statuses.shift() ?? 200;

        if (status === 0) throw new TypeError("fetch failed");

        return new Response("web-1: rack 4", { status });
    });

/** Call the tool and let the waits between tries pass on the test's clock. */
const read = (host: string) =>
    Effect.gen(function* () {
        const plugin = yield* loadPlugin(file);

        const call = yield* Effect.forkChild(
            callTool(plugin, "inventory_read", { host })
        );

        return yield* passingTime(call);
    });

it.effect("tries again after two server errors, and answers the record", () => {
    const http = answering(503, 502, 200);

    return Effect.gen(function* () {
        expect(yield* read("web 1")).toMatchObject({
            text: "web-1: rack 4",
            isError: false,
        });
        expect(http.requests).toEqual(
            Array.from(
                { length: 3 },
                () => "GET https://inventory.example/hosts/web%201"
            )
        );
    }).pipe(Effect.provide(http.layer));
});

it.effect(
    "answers a clean error after three failed tries: a read changed nothing",
    () => {
        const http = answering(503, 502, 500, 200);

        return Effect.gen(function* () {
            const result = yield* read("web-1");

            expect(result).toMatchObject({
                text: "The inventory did not answer (500).",
                isError: true,
                data: { error: { tag: "InventoryFailed" } },
            });
            expect(result.unknownOutcome).not.toBe(true);
            expect(http.requests).toHaveLength(3);
        }).pipe(Effect.provide(http.layer));
    }
);

it.effect("does not repeat a request for a host that does not exist", () => {
    const http = answering(404, 200);

    return Effect.gen(function* () {
        expect(yield* read("web-9")).toMatchObject({
            text: "No host web-9.",
            isError: true,
        });
        expect(http.requests).toHaveLength(1);
    }).pipe(Effect.provide(http.layer));
});

it.effect(
    "is interrupted at the deadline, and the host answers an unknown outcome",
    () => {
        // An upstream that never answers.
        const http = fakeHttp(() => new Promise<Response>(() => undefined));

        return Effect.gen(function* () {
            const plugin = yield* loadPlugin(file);

            const call = yield* Effect.forkChild(
                callTool(plugin, "inventory_read", { host: "web-1" })
            );

            yield* TestClock.adjust("10 seconds");

            expect(yield* Fiber.join(call)).toMatchObject({
                isError: true,
                unknownOutcome: true,
                text: "inventory_read did not answer in time. Deadline passed after 10 seconds; its outcome is unknown",
            });
        }).pipe(Effect.provide(http.layer));
    }
);
