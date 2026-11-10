// The runs of a session: one run for the Inputs of its inbox, again until the inbox is empty. Inputs come in through
// the Journal's inbox, and steer a run that is active.
import { Effect, FiberMap, Queue } from "effect";
import type { Journal } from "../agent/journal.ts";
import type { Input } from "../core/ports.ts";
import { inputText } from "./prompt.ts";
import { runOf, type RunParts } from "./run-once.ts";
import type { Session, Sessions } from "./session.ts";

/**
 * Give Inputs to a session: `take`. A running agent takes them at its next turn boundary, an idle one starts a run.
 * `held` runs once they are in the Journal's inbox, before the agent can take them.
 */
export const driverOf = (
    deps: RunParts & {
        readonly sessions: Sessions;
        readonly runs: FiberMap.FiberMap<string>;
        readonly journal: Journal["Service"];
    }
) => {
    const { sessions, runs, journal } = deps;
    const runOnce = runOf(deps);

    // Take the inbox into runs until it is empty. An Input stays unread in the Journal until a message that
    // carries it is in the transcript; messages steered into a run are in the inbox too.
    // `session.running` changes only at points without a yield, so `wake` and `drive` agree on it.
    const drive = (session: Session) =>
        Effect.gen(function* () {
            const ticketId = session.ticket.id;

            while (sessions.get(ticketId) === session) {
                yield* Queue.clear(session.agent.steering);

                const inputs = yield* journal.inbox(ticketId);

                if (inputs.length === 0) {
                    session.running = false;

                    // An Input that came while the flag changed starts one more run here.
                    if ((yield* journal.inbox(ticketId)).length === 0) return;

                    session.running = true;
                    continue;
                }

                yield* runOnce(
                    session,
                    inputs.map(inputText).join("\n\n"),
                    inputs.map((input) => input.id)
                );
            }
        });

    const wake = (session: Session) =>
        Effect.gen(function* () {
            if (session.running) return;

            session.running = true;
            yield* FiberMap.run(runs, session.ticket.id, drive(session));
        });

    return (
        session: Session,
        inputs: ReadonlyArray<Input>,
        held: Effect.Effect<void>
    ) =>
        Effect.gen(function* () {
            const ticketId = session.ticket.id;

            const fresh = yield* Effect.filter(inputs, (input) =>
                journal.enqueue(ticketId, input)
            );

            yield* held;

            if (session.running) {
                for (const input of fresh) {
                    yield* Queue.offer(session.agent.steering, {
                        text: inputText(input),
                        inputIds: [input.id],
                    });
                }
            }

            yield* wake(session);
        });
};
