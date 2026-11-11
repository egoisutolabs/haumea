// The agent runtime: one agent loop per Ticket, bound to its current Assignment, with the MCP tools behind the tool
// guard and a report tool. The launch, delivery and halt effects drive it; it reports back to the Engine.
import { readFileSync } from "node:fs";
import { Effect, FiberMap, Layer } from "effect";
import { Journal } from "../agent/journal.ts";
import { Services } from "../app/catalog.ts";
import { Destinations } from "../app/destinations.ts";
import { Lessons } from "../core/lessons.ts";
import type { Assignment } from "../core/models/assignment.ts";
import type { Ticket } from "../core/models/ticket.ts";
import { Channels, PolicySource, Store, type Input } from "../core/ports.ts";
import { ScheduleBook } from "../core/schedule-book.ts";
import { Llm } from "../llm.ts";
import { Toolbox } from "../tools/mcp.ts";
import { Activities } from "./activity.ts";
import { quickJs } from "./code-sandbox.ts";
import { driverOf } from "./drive.ts";
import { EngineCalls } from "./engine-calls.ts";
import type { GuardServices } from "./guard.ts";
import { hooksOf } from "./hooks.ts";
import { promptOf } from "./prompt.ts";
import { cutCalls, reconciler } from "./reconcile.ts";
import { AgentRuntime, ExecutorSettings, type Uncertain } from "./runtime.ts";
import { sessionsOf } from "./session.ts";
import { workerSlots } from "./slots.ts";
import { specOf } from "./spec.ts";
import { StoredScripts } from "./stored-scripts.ts";

export { AgentRuntime, ExecutorSettings, type Uncertain } from "./runtime.ts";

export { INTERRUPTED, NOT_RUN } from "./reconcile.ts";

export {
    failureText,
    resumeNote,
    TRANSIENT_BACKOFF,
    TRANSIENT_TRIES,
} from "./run-failures.ts";

/** The agent runtime on the Effect agent loop. */
export const AgentExecutor = Layer.effect(
    AgentRuntime,
    Effect.gen(function* () {
        const config = yield* ExecutorSettings;
        const toolbox = yield* Toolbox;
        const journal = yield* Journal;
        const activities = yield* Activities;
        const catalog = (yield* Services).all;
        const policies = yield* PolicySource;
        const services = yield* Effect.context<GuardServices>();
        const slots = yield* workerSlots(config.maxWorkers);
        const runs = yield* FiberMap.make<string>();

        // The tools by name, read at each use: a tool server that connected after the start has its tools here.
        const toolsByName = () =>
            new Map(toolbox.tools.map((tool) => [tool.name, tool]));

        // What the parts of a run share. Each part names what it reads of them.
        const parts = {
            config,
            llm: yield* Llm,
            toolbox,
            toolsByName,
            journal,
            store: yield* Store,
            calls: yield* EngineCalls,
            book: yield* ScheduleBook,
            stored: (yield* StoredScripts).all,
            destinations: yield* Destinations,
            lessons: yield* Lessons,
            policies,
            services,
            slots,
            runs,
        };

        const promptFor = promptOf({
            ...parts,
            basePrompt: readFileSync(config.prompt, "utf8"),
            policies,
            catalog,
            notes: (yield* Channels).notes,
        });

        const sessions = sessionsOf({
            ...parts,
            activities,
            reconcile: reconciler(parts),
        });

        const hooksFor = hooksOf({ ...parts, sessions });

        // The QuickJS module of `haumea_code`, loaded once for every script.
        const wasm = quickJs();
        const specFor = specOf({ ...parts, wasm, promptFor, hooksFor });
        const take = driverOf({ ...parts, sessions, specFor, hooksFor });

        const launch = (ticket: Ticket, assignment: Assignment) =>
            Effect.map(
                sessions.bind(ticket, assignment.id),
                (bound) => bound.uncertain
            );

        // An Input stays unread in the Journal until the turn that carries it is in the transcript.
        const deliver = (
            ticket: Ticket,
            assignmentId: string,
            inputs: ReadonlyArray<Input>,
            held: Effect.Effect<void> = Effect.void
        ) =>
            Effect.gen(function* () {
                const current = sessions.get(ticket.id);

                // After a restart, a session that waited (no new Assignment) is bound again here.
                if (
                    current !== undefined &&
                    current.assignmentId !== assignmentId
                )
                    return false;

                const { session } = yield* sessions.bind(ticket, assignmentId);

                yield* take(session, inputs, held);

                return true;
            });

        const halt = (
            ticketId: string,
            assignmentId: string,
            record: (
                cut: ReadonlyArray<Uncertain>
            ) => Effect.Effect<void> = () => Effect.void
        ) =>
            Effect.gen(function* () {
                const session = sessions.get(ticketId);

                // The session of another Assignment is not this stop's: its calls are its own.
                if (
                    session !== undefined &&
                    session.assignmentId !== assignmentId
                )
                    return [];

                // After a restart no session is in memory, and the stopped Assignment's cut calls are still in
                // the Journal: they are accounted for here, as nothing else will bind this Assignment again.
                if (session !== undefined) yield* sessions.drop(ticketId);

                return yield* cutCalls(journal, ticketId, record);
            });

        return { launch, deliver, halt };
    })
);
