// Tests of the state's lock: one haumea serves one state, and a haumea that ended without its release holds nothing.
import {
    chmodSync,
    existsSync,
    mkdtempSync,
    statSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Result } from "effect";
import { HaumeaConfig } from "../src/app/config.ts";
import { ConfiguredState } from "../src/app/layers.ts";
import { Store } from "../src/core/ports.ts";
import { lockFile, stateLock } from "../src/store/state-lock.ts";

const state = () =>
    join(mkdtempSync(join(tmpdir(), "haumea-lock-")), "state", "haumea.db");

describe("the lock of the state", () => {
    it.effect(
        "is held while a haumea serves the state, and free again after it",
        () =>
            Effect.gen(function* () {
                const path = state();

                yield* Effect.scoped(
                    Effect.gen(function* () {
                        yield* stateLock(path);
                        expect(existsSync(lockFile(path))).toBe(true);
                        // The same process holds it: a second part of this haumea is not another haumea.
                        yield* stateLock(path);
                    })
                );
                expect(existsSync(lockFile(path))).toBe(false);
            })
    );

    it.effect(
        "refuses a state that another running haumea serves, and takes over from one that is gone",
        () =>
            Effect.gen(function* () {
                const path = state();

                yield* Effect.scoped(stateLock(path));

                // The parent of the test runner: a process that runs, and is not this one.
                writeFileSync(lockFile(path), `${process.ppid}\n`);

                const refused = yield* Effect.result(
                    Effect.scoped(stateLock(path))
                );

                expect(
                    Result.isFailure(refused) && refused.failure.message
                ).toContain(`process ${process.ppid}`);

                // No process has this id: the haumea that wrote it is gone.
                writeFileSync(lockFile(path), "2147483646\n");
                yield* Effect.scoped(stateLock(path));
                expect(existsSync(lockFile(path))).toBe(false);
            })
    );

    it.effect(
        "is held by the state of a haumea that serves, for as long as its layer lives",
        () =>
            Effect.gen(function* () {
                const path = state();

                // SAFETY: the state's layer reads only `state.path` of the config.
                const config = {
                    state: { path },
                } as typeof HaumeaConfig.Service;

                const served = ConfiguredState.pipe(
                    Layer.provide(Layer.succeed(HaumeaConfig, config))
                );

                yield* Effect.scoped(
                    Effect.gen(function* () {
                        const context = yield* Layer.build(served);

                        yield* Store.pipe(Effect.provideContext(context));
                        expect(existsSync(lockFile(path))).toBe(true);
                    })
                );
                expect(existsSync(lockFile(path))).toBe(false);
            })
    );

    it.effect(
        "makes a new state for the owner alone, and leaves the mode of a state that is there",
        () =>
            Effect.gen(function* () {
                const path = join(state(), "..", "fresh", "haumea.db");

                // SAFETY: the state's layer reads only `state.path` of the config.
                const config = {
                    state: { path },
                } as typeof HaumeaConfig.Service;

                const serve = Effect.scoped(
                    Layer.build(
                        ConfiguredState.pipe(
                            Layer.provide(Layer.succeed(HaumeaConfig, config))
                        )
                    ).pipe(
                        Effect.flatMap((context) =>
                            Store.pipe(Effect.provideContext(context))
                        )
                    )
                );

                yield* serve;
                expect(statSync(dirname(path)).mode & 0o777).toBe(0o700);
                expect(statSync(path).mode & 0o777).toBe(0o600);

                // A person who opened the state to a group keeps that.
                chmodSync(path, 0o640);
                yield* serve;
                expect(statSync(path).mode & 0o777).toBe(0o640);
            })
    );
});
