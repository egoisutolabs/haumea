// The orchestrator's mailbox: the texts that start a run or join one, and the notices that wait for a run's end.
import { Clock, Effect, FiberMap, Queue, Ref } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { AgentState } from "../agent/loop.ts";
import { ORCHESTRATOR, remember } from "./memory.ts";

/**
 * Make the mailbox of one orchestrator. `turn` is one run on the texts that wait; the text it answers, when there
 * is one, waits for the next run.
 */
export const mailbox = <E>(
    journal: Journal["Service"],
    state: AgentState,
    turn: (text: string) => Effect.Effect<string | undefined, E>
) =>
    Effect.gen(function* () {
        const inbox = yield* Queue.unbounded<string>();
        const runs = yield* FiberMap.make<string>();
        const status = yield* Ref.make({ running: false });
        let noticed = 0;

        // The notices that came during a run wait in the Journal's inbox, not in memory: the effect that brought
        // one is done once it is stored, and a crash before the run's end does not lose it. Each joins the history
        // and leaves the inbox in one write.
        const flushHeld = Effect.flatMap(journal.inbox(ORCHESTRATOR), (held) =>
            Effect.forEach(
                held,
                (input) => remember(journal, state, input.text, [input.id]),
                { discard: true }
            )
        );

        // Notices that a crash left in the inbox join the history now.
        yield* flushHeld;

        const drive = Effect.gen(function* () {
            yield* Ref.set(status, { running: true });

            for (;;) {
                const texts = [
                    ...(yield* Queue.clear(inbox)),
                    ...(yield* Queue.clear(state.steering)).map(
                        (steer) => steer.text
                    ),
                ];

                if (texts.length === 0) break;

                const reminder = yield* turn(texts.join("\n\n"));

                if (reminder !== undefined) yield* Queue.offer(inbox, reminder);

                yield* flushHeld;
            }
        }).pipe(
            Effect.ensuring(
                Ref.set(status, { running: false }).pipe(
                    Effect.andThen(flushHeld)
                )
            )
        );

        const wake = FiberMap.run(runs, ORCHESTRATOR, drive, {
            onlyIfMissing: true,
        }).pipe(Effect.asVoid);

        // A text for a running orchestrator joins at its next turn boundary, never between a tool call and its result.
        const deliver = (text: string) =>
            Effect.gen(function* () {
                if ((yield* Ref.get(status)).running) {
                    yield* Queue.offer(state.steering, { text });

                    return;
                }

                yield* Queue.offer(inbox, text);
                yield* wake;
            });

        // A notice never starts a turn. During a run it waits, and joins the history when the run ends.
        const notice = (text: string) =>
            Effect.gen(function* () {
                if ((yield* Ref.get(status)).running) {
                    noticed += 1;

                    yield* journal.enqueue(ORCHESTRATOR, {
                        id: `notice:${yield* Clock.currentTimeMillis}:${noticed}`,
                        text,
                        from: "haumea",
                        human: false,
                    });

                    return;
                }

                yield* remember(journal, state, text);
            });

        return { deliver, notice };
    });
