// What the models cost since this process started: requests and tokens, in all and for each of the last minutes.
// It lives in memory only. The budget and the bill are LiteLLM's; this shows a person where the tokens go now.
import { Clock, Context, Effect, Layer, Ref } from "effect";

/** The counts of some model requests. `failed` requests have no token usage. */
export interface UsageCount {
    readonly calls: number;
    readonly failed: number;
    readonly inputTokens: number;
    readonly cachedTokens: number;
    readonly outputTokens: number;
}

/** One answered or failed request, as the meter takes it. */
export interface UsageEntry {
    readonly failed?: boolean;
    readonly inputTokens?: number | undefined;
    readonly cachedTokens?: number | undefined;
    readonly outputTokens?: number | undefined;
}

/** The counts of one minute, by the time the minute started. */
export interface UsageMinute extends UsageCount {
    readonly at: number;
}

export interface UsageSnapshot {
    /** When the count started: the start of this process. */
    readonly since: number;
    readonly total: UsageCount;
    /** By the role of the model: `worker`, `assessor`. */
    readonly models: Readonly<Record<string, UsageCount>>;
    /** The minutes with a request, oldest first, at most `MINUTES_KEPT`. */
    readonly minutes: ReadonlyArray<UsageMinute>;
}

/** How many minutes the meter keeps. */
export const MINUTES_KEPT = 60;

const MINUTE = 60_000;

const NONE: UsageCount = {
    calls: 0,
    failed: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
};

/** `count` with one more request. */
export const counted = (count: UsageCount, entry: UsageEntry): UsageCount => ({
    calls: count.calls + 1,
    failed: count.failed + (entry.failed === true ? 1 : 0),
    inputTokens: count.inputTokens + (entry.inputTokens ?? 0),
    cachedTokens: count.cachedTokens + (entry.cachedTokens ?? 0),
    outputTokens: count.outputTokens + (entry.outputTokens ?? 0),
});

/** The snapshot with one more request of `model` at `now`. Minutes older than the kept window are dropped. */
export const recorded = (
    snapshot: UsageSnapshot,
    model: string,
    entry: UsageEntry,
    now: number
): UsageSnapshot => {
    const at = now - (now % MINUTE);
    const last = snapshot.minutes.at(-1);

    const minutes =
        last?.at === at
            ? [
                  ...snapshot.minutes.slice(0, -1),
                  { ...counted(last, entry), at },
              ]
            : [...snapshot.minutes, { ...counted(NONE, entry), at }];

    return {
        since: snapshot.since,
        total: counted(snapshot.total, entry),
        models: {
            ...snapshot.models,
            [model]: counted(snapshot.models[model] ?? NONE, entry),
        },
        minutes: minutes.filter(
            (minute) => minute.at > at - MINUTES_KEPT * MINUTE
        ),
    };
};

/** The meter of the model requests. The model service writes it; the dashboard reads it. */
export class ModelUsage extends Context.Service<
    ModelUsage,
    {
        readonly record: (
            model: string,
            entry: UsageEntry
        ) => Effect.Effect<void>;
        readonly snapshot: Effect.Effect<UsageSnapshot>;
    }
>()("haumea/ModelUsage") {
    static readonly layer = Layer.effect(
        ModelUsage,
        Effect.gen(function* () {
            const state = yield* Ref.make<UsageSnapshot>({
                since: yield* Clock.currentTimeMillis,
                total: NONE,
                models: {},
                minutes: [],
            });

            return {
                record: (model, entry) =>
                    Effect.flatMap(Clock.currentTimeMillis, (now) =>
                        Ref.update(state, (snapshot) =>
                            recorded(snapshot, model, entry, now)
                        )
                    ),
                snapshot: Ref.get(state),
            };
        })
    );
}
