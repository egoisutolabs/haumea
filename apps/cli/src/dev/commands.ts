// The operator's commands of the harness: a line that starts with `/` is an action of a person, not a message.
import { Effect } from "effect";
import type { EngineForPeople } from "@haumea/core/core/engine.ts";

/** The operator's commands of the harness: what a person does outside a conversation (`EngineForPeople`). */
export const operatorCommand = (engine: EngineForPeople, line: string) =>
    Effect.gen(function* () {
        const [command = "", target = "", ...rest] = line.slice(1).split(/\s+/);
        const text = rest.join(" ");

        const say = (what: string) =>
            Effect.sync(() => console.log(`[haumea] ${what}`));

        const answer = (done: boolean, did: string, not: string) =>
            say(done ? did : not);

        switch (command) {
            case "stop":
                return yield* engine
                    .stop(target, text || "stopped by the operator")
                    .pipe(Effect.andThen(say(`stopped ${target}`)));
            case "retry":
                return yield* engine
                    .retry(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `retrying ${target}`,
                                `${target} is not blocked or failed`
                            )
                        )
                    );
            case "status":
                return yield* engine
                    .requestStatus(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `asked ${target} for its status`,
                                `${target} is not waiting`
                            )
                        )
                    );
            case "note":
                return yield* engine
                    .note(target, text)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `noted on ${target}`,
                                `${target} is not open`
                            )
                        )
                    );
            case "reevaluate":
                return yield* engine
                    .reevaluate(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `${target} goes to a fresh Eval`,
                                `no Trigger ${target}`
                            )
                        )
                    );
            case "unsubscribe":
                return yield* engine
                    .unsubscribe(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `every Ticket left ${target}`,
                                `no Ticket was on ${target}`
                            )
                        )
                    );
            case "dismiss":
                return yield* engine
                    .dismiss(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `dismissed ${target}`,
                                `${target} is not an unavailable Decision`
                            )
                        )
                    );
            default:
                return yield* say(
                    "commands: /stop <ticket> [reason], /retry <ticket>, /status <ticket>, /note <ticket> <text>, /reevaluate <trigger>, /unsubscribe <thread>, /dismiss <decision>"
                );
        }
    });
