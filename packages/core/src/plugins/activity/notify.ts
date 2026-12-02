// Send activity notices with independent deadlines. Failures never become Engine work.
import { Effect, Queue, type Duration } from "effect";
import type { ActivityEntry } from "../../admin/activity.ts";
import type { LoadedPlugin } from "../loaded.ts";
import { redactorOf } from "../redact/registry.ts";
import { PluginFailure, ran } from "../work.ts";

/** Notify all activity hooks concurrently. Log failures and timeouts without retrying. */
export const activityNotice = (
    plugins: ReadonlyArray<LoadedPlugin>,
    entry: ActivityEntry,
    timeout: Duration.Input = "5 seconds"
) =>
    Effect.forEach(
        plugins.flatMap((plugin) =>
            plugin.hooks.flatMap((hooks) =>
                hooks.activity === undefined
                    ? []
                    : [
                          {
                              name: plugin.name,
                              notify: hooks.activity,
                              redact: redactorOf(plugin),
                          },
                      ]
            )
        ),
        ({ name, notify, redact }) =>
            ran(() => notify({ ...entry })).pipe(
                Effect.timeout(timeout),
                Effect.catch((error) =>
                    Effect.logWarning("a plugin's activity hook failed", {
                        plugin: name,
                        entry: entry.id,
                        error: redact(
                            String(
                                error instanceof PluginFailure
                                    ? error.cause
                                    : error
                            )
                        ),
                    })
                )
            ),
        { concurrency: "unbounded", discard: true }
    );

/** Each plugin drains its own 200-entry queue. Overflow drops the oldest waiting notice. */
export const activityQueues = (plugins: ReadonlyArray<LoadedPlugin>) =>
    Effect.forEach(plugins, (plugin) =>
        Effect.gen(function* () {
            const queue = yield* Queue.make<ActivityEntry>({
                capacity: 200,
                strategy: "sliding",
            });

            let dropped = 0;
            yield* Queue.take(queue).pipe(
                Effect.flatMap((entry) => activityNotice([plugin], entry)),
                Effect.forever,
                Effect.forkScoped
            );
            yield* Effect.gen(function* () {
                yield* Effect.sleep("1 minute");

                if (dropped === 0) return;
                const count = dropped;
                dropped = 0;
                yield* Effect.logWarning(
                    "a plugin's activity queue dropped notices",
                    { plugin: plugin.name, count }
                );
            }).pipe(Effect.forever, Effect.forkScoped);

            const offer = (entry: ActivityEntry) =>
                Effect.gen(function* () {
                    if ((yield* Queue.size(queue)) >= 200) dropped++;
                    yield* Queue.offer(queue, entry);
                });

            /** The offer, with how many notices wait: the feed gives a hook that keeps up the time to do so. */
            return Object.assign(offer, { waiting: Queue.size(queue) });
        })
    );
