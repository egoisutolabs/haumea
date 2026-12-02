// Slow and broken hooks do not block healthy plugins.
import { Effect, Logger } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Store } from "../../src/core/ports.ts";
import { newActivityPoll } from "../../src/plugins/activity.ts";
import { activityNotice } from "../../src/plugins/activity/notify.ts";
import { Plugins } from "../../src/plugins/load.ts";

import { MemoryState } from "../support/plugin/activity.ts";
import { notifyActivity, run } from "../../src/testing.ts";
import { decision, entry, watch } from "../support/plugin/activity.ts";

afterEach(() => vi.restoreAllMocks());

describe("plugin activity", () => {
    it("delivers later entries to a healthy plugin while another hook waits", async () => {
        const seen: string[] = [];

        const plugins = await Promise.all([
            watch(() => Effect.never),
            watch((event) => void seen.push(event.id)),
        ]);

        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const store = yield* Store;
                    const poll = yield* newActivityPoll(1000);

                    for (let i = 0; i < 4; i++)
                        yield* store.saveDecision(decision(`d${i}`, 1000));
                    yield* poll.pipe(Effect.forkScoped);
                    yield* Effect.promise(() =>
                        vi.waitFor(
                            () =>
                                expect(seen).toEqual([
                                    "d0:decision:1000",
                                    "d1:decision:1000",
                                    "d2:decision:1000",
                                    "d3:decision:1000",
                                ]),
                            { timeout: 500 }
                        )
                    );
                })
            ).pipe(
                Effect.provideService(Plugins, plugins),
                Effect.provide(MemoryState)
            )
        );
    });

    it("runs the testing helper through an Effect hook", async () => {
        const calls: string[] = [];

        await run(
            notifyActivity(
                await watch(() => Effect.sync(() => void calls.push("effect"))),
                entry
            )
        );
        expect(calls).toEqual(["effect"]);
    });

    it("logs failures and times out stuck hooks without losing other plugins' notices", async () => {
        const good = vi.fn();
        const logs: string[] = [];

        const plugins = await Promise.all([
            watch(() => {
                throw new Error("broken-private-secret");
            }),
            watch(() => Effect.fail(new Error("rejected"))),
            watch(() => Effect.die("died")),
            watch(() => Effect.never),
            watch(good),
        ]);

        const logger = Logger.layer([
            Logger.make(
                (event) => void logs.push(JSON.stringify(event.message))
            ),
        ]);

        await Effect.runPromise(
            activityNotice(plugins, entry, "20 millis").pipe(
                Effect.provide(logger)
            )
        );
        expect(good).toHaveBeenCalledOnce();

        expect(logs.join(" ")).not.toContain("broken-private-secret");

        for (const reason of [
            "[redacted:env:CLIENT_KEY]",
            "rejected",
            "died",
            "20ms",
        ])
            expect(logs.join(" ")).toContain(reason);
    });
});
