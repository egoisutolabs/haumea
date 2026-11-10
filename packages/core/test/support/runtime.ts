// The agent runtime as Executor tests drive it: what the launch and delivery effects and the Engine would do.
import { Effect } from "effect";
import { Journal } from "../../src/agent/journal.ts";
import { restartCase } from "../../src/core/lifecycle/restart.ts";
import { Step } from "../../src/core/lifecycle/step.ts";
import { replace } from "../../src/core/lifecycle/ticket.ts";
import type { Assignment } from "../../src/core/models/assignment.ts";
import {
    currentAssignment,
    type Ticket,
} from "../../src/core/models/ticket.ts";
import { Store, type Input } from "../../src/core/ports.ts";
import { AgentRuntime } from "../../src/executor/agent.ts";
import { RecordedCalls } from "./engine-calls.ts";

const RESTARTED_AT = "2026-11-06T01:00:00Z";

const assignment = (id: string): Assignment => ({
    id,
    state: "running",
    createdAt: "2026-11-06T00:00:00Z",
});

/**
 * Drive the runtime as the effects would. Its calls to the Engine go to the recorder (`recordingCalls`): `reports`
 * and `others`, such as hand-backs.
 */
export const runtimeHarness = () =>
    Effect.gen(function* () {
        const runtime = yield* AgentRuntime;
        const store = yield* Store;
        const journal = yield* Journal;
        const { reports, others } = yield* RecordedCalls;

        const current = new Map<string, string>();

        const assignmentOf = (ticket: Ticket) =>
            current.get(ticket.id) ?? `${ticket.id}:a0`;

        // As the Engine would: the stored Ticket runs this Assignment, so the guard lets its calls run.
        const bindStored = (ticket: Ticket, id: string) =>
            Effect.gen(function* () {
                const stored = (yield* store.ticket(ticket.id)) ?? ticket;

                yield* store.saveTicket({
                    ...stored,
                    assignments: [
                        ...(stored.assignments ?? []),
                        assignment(id),
                    ],
                });
            });

        // The Inputs that wait for a Ticket's agent, as the agent reads them.
        const waiting = (ticket: Ticket): ReadonlyArray<Input> =>
            (ticket.inputs ?? [])
                .filter((input) =>
                    (ticket.undelivered ?? []).includes(input.id)
                )
                .map((input) => ({
                    id: input.id,
                    text: input.text ?? "",
                    from: "haumea",
                    human: false,
                }));

        const running = (ticket: Ticket, assignment: Assignment) =>
            Effect.gen(function* () {
                const started = { ...assignment, state: "running" as const };

                current.set(ticket.id, started.id);
                yield* store.saveTicket({
                    ...ticket,
                    assignments: (ticket.assignments ?? []).map((entry) =>
                        entry.id === started.id ? started : entry
                    ),
                });

                return started;
            });

        // The restart rule as the Engine applies it (`restartCase`, then `replace`). A Ticket that the test gives
        // without an Assignment ran one when the process stopped: the state a crash left.
        const restart = (ticket: Ticket) =>
            Effect.gen(function* () {
                const id = assignmentOf(ticket);
                const stored = (yield* store.ticket(ticket.id)) ?? ticket;

                if (currentAssignment(stored) === undefined)
                    yield* bindStored(ticket, id);

                const cut = (yield* store.ticket(ticket.id)) ?? ticket;
                const live = currentAssignment(cut);
                const kind = restartCase(cut);

                if (kind === "none" || kind === "keep" || live === undefined)
                    return;

                if (kind === "launch") {
                    const started = yield* running(cut, live);

                    yield* runtime.launch(cut, started);
                    yield* runtime.deliver(cut, started.id, waiting(cut));

                    return;
                }

                if (kind === "deliver") {
                    current.set(ticket.id, live.id);
                    yield* runtime.deliver(cut, live.id, waiting(cut));

                    return;
                }

                const step = replace(cut, live.id, "restart", RESTARTED_AT);

                if (!Step.$is("Next")(step))
                    return yield* Effect.die("restart refused");

                const fresh = currentAssignment(step.ticket) ?? assignment(id);
                const started = yield* running(step.ticket, fresh);

                yield* runtime.launch(step.ticket, started);
                yield* runtime.deliver(
                    step.ticket,
                    started.id,
                    waiting(step.ticket)
                );
            });

        const executor = {
            /** The launch of the first Assignment, then the delivery of its Inputs. */
            start: (ticket: Ticket, inputs: ReadonlyArray<Input>) =>
                Effect.gen(function* () {
                    const id = assignmentOf(ticket);

                    current.set(ticket.id, id);
                    yield* bindStored(ticket, id);
                    yield* runtime.launch(ticket, assignment(id));
                    yield* runtime.deliver(ticket, id, inputs);
                }),
            deliver: (ticket: Ticket, input: Input) =>
                Effect.asVoid(
                    runtime.deliver(ticket, assignmentOf(ticket), [input])
                ),
            /** The restart rule as the Engine applies it: each case of `restartCase`. */
            recover: (tickets: ReadonlyArray<Ticket>) =>
                Effect.forEach(tickets, (ticket) => restart(ticket), {
                    discard: true,
                }),
            stop: (ticketId: string) =>
                runtime.halt(
                    ticketId,
                    current.get(ticketId) ?? `${ticketId}:a0`
                ),
            unread: (ticketId: string) =>
                Effect.map(journal.inbox(ticketId), (inputs) =>
                    inputs.map((input) => input.id)
                ),
        };

        return { executor, reports, others };
    });
