// Queue overflow drops old notices and reports the count.
import { Effect, Logger } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { activityQueues } from "../../src/plugins/activity/notify.ts";

import { entry, watch } from "../support/plugin/activity.ts";

afterEach(() => vi.restoreAllMocks());

describe("plugin activity", () => {
    it("drops the oldest waiting entries beyond 200 and counts drops in one warning per minute", async () => {
        vi.useFakeTimers();

        try {
            const seen: string[] = [];
            const logs: string[] = [];

            const logger = Logger.layer([
                Logger.make(
                    (event) => void logs.push(JSON.stringify(event.message))
                ),
            ]);

            let release = () => {};

            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });

            const plugin = await watch((event) =>
                Effect.promise(async () => {
                    seen.push(event.id);

                    if (event.id === "first") await gate;
                })
            );

            const running = Effect.runPromise(
                Effect.scoped(
                    Effect.gen(function* () {
                        const [enqueue] = yield* activityQueues([plugin]);
                        yield* enqueue!({ ...entry, id: "first" });
                        yield* Effect.sleep("10 millis");

                        for (let i = 0; i < 205; i++)
                            yield* enqueue!({ ...entry, id: `q${i}` });
                        release();
                        yield* Effect.sleep("1 second");
                        expect(seen).toEqual([
                            "first",
                            ...Array.from(
                                { length: 200 },
                                (_, i) => `q${i + 5}`
                            ),
                        ]);
                        expect(logs).toEqual([]);
                        yield* Effect.sleep("2 minutes");
                    })
                ).pipe(Effect.provide(logger))
            );

            const completed = expect(running).resolves.toBeUndefined();
            await vi.advanceTimersByTimeAsync(122_000);
            await completed;
            expect(logs).toHaveLength(1);
            expect(logs[0]).toContain('"count":5');
        } finally {
            vi.useRealTimers();
        }
    });
});
