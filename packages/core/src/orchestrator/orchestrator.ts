// The orchestrator: one agent that runs all the time, decides each candidate, and remembers across conversations. It
// tracks the attempts of each candidate request, delivers their cards, and removes each pending card when its wait
// ends.
import { Deferred, Effect, Context, Layer } from "effect";
import { readFileSync } from "node:fs";
import { candidateCard } from "../assessor/assessment.ts";
import {
    type Assessment,
    AssessorError,
    type Candidate,
    Assessor,
    Store,
    Channels,
} from "../core/ports.ts";
import { connectedSystems, Toolbox } from "../tools/mcp.ts";
import { Journal } from "../agent/journal.ts";
import {
    newAgentState,
    run,
    type AgentSpec,
    type LoopHooks,
} from "../agent/loop.ts";
import { Llm, withModel } from "../llm.ts";
import { cardId, type PendingCards, failAll, remindOrFail } from "./cards.ts";
import { modelFault } from "../llm/health.ts";
import { mailbox } from "./mailbox.ts";
import { compactIfLong, ORCHESTRATOR, restored } from "./memory.ts";
import { orchestratorTools } from "./tools.ts";

/** The orchestrator's Journal id stays available from this module. */
export { ORCHESTRATOR } from "./memory.ts";

/** For how many triggers the orchestrator keeps the count of its attempts. */
const ATTEMPTS_KEPT = 1_000;

/** Submit candidates through one orchestrator mailbox, with a distinct id for every attempt. */
export const candidateRequests = (deps: {
    readonly pending: PendingCards;
    readonly toolbox: Toolbox["Service"];
    readonly deliver: (text: string) => Effect.Effect<void>;
}) => {
    const { pending, toolbox, deliver } = deps;

    // The attempts of each trigger, so a card of an expired attempt cannot decide a later one. Only the
    // newest triggers are kept: a decision of an attempt that old cannot come any more.
    const attempts = new Map<string, number>();

    const assess = (candidate: Candidate) =>
        Effect.gen(function* () {
            const assessment = yield* Deferred.make<
                Assessment,
                AssessorError
            >();

            const triggerId = candidate.trigger.id;
            const attempt = (attempts.get(triggerId) ?? 0) + 1;
            const id = cardId(triggerId, attempt);

            // Set again at the end of the map, so the oldest entry is the trigger not tried for the longest.
            attempts.delete(triggerId);

            attempts.set(triggerId, attempt);

            for (const oldest of attempts.keys()) {
                if (attempts.size <= ATTEMPTS_KEPT) break;

                attempts.delete(oldest);
            }

            pending.set(id, { candidate, assessment, reminded: false });

            // The wait ends with the attempt: a decision that comes later finds no card.
            return yield* deliver(
                `Candidate card\ncard_id: ${id}\ntrigger_id: ${triggerId}\n${candidateCard(candidate, connectedSystems(toolbox.tools))}`
            ).pipe(
                Effect.andThen(Deferred.await(assessment)),
                Effect.ensuring(Effect.sync(() => pending.delete(id)))
            );
        });

    return assess;
};

/** The settings of the orchestrator: its prompt file, its turn limit, and its compaction limits. */
export class OrchestratorSettings extends Context.Service<
    OrchestratorSettings,
    {
        readonly prompt: string;
        readonly maxTurns: number;
        readonly maxMessages: number;
        readonly keepMessages: number;
    }
>()("haumea/OrchestratorSettings") {}

/** The orchestrator, as the Assessor port and the Reports pump see it. */
export class Orchestrator extends Context.Service<
    Orchestrator,
    {
        /** Decide one candidate. The Engine's deadline bounds the wait. */
        readonly assess: (
            candidate: Candidate
        ) => Effect.Effect<Assessment, AssessorError>;
        /** Add a fact to the orchestrator's memory, such as how a Ticket ended. It starts no run. */
        readonly notice: (text: string) => Effect.Effect<void>;
    }
>()("haumea/Orchestrator") {}

/** The orchestrator's agent, with its tools, memory and compaction. */
export const OrchestratorLive = Layer.effect(
    Orchestrator,
    Effect.gen(function* () {
        const config = yield* OrchestratorSettings;
        const llm = yield* Llm;
        const store = yield* Store;
        const journal = yield* Journal;
        const toolbox = yield* Toolbox;

        const notes = (yield* Channels).notes
            .map((note) => `- ${note}`)
            .join("\n");

        const system = `${readFileSync(config.prompt, "utf8")}\n\nSources:\n${notes}`;

        const state = yield* newAgentState(yield* restored(journal));
        const pending: PendingCards = new Map();

        const spec: AgentSpec = {
            system,
            tools: orchestratorTools(pending, store),
            maxTurns: config.maxTurns,
            toolExecution: "sequential",
        };

        // The orchestrator has host tools only: no MCP tools, and no tool that answers an Approval.
        const hooks: LoopHooks = {
            beforeToolCall: () =>
                Effect.succeed({ allowed: true, reason: "host tool" }),
            runTool: (call, tool) => tool.run(call.args),
            onMessage: (message) => journal.append(ORCHESTRATOR, message),
        };

        const limits = {
            maxMessages: config.maxMessages,
            keepMessages: config.keepMessages,
        };

        // One run on the texts that wait. Answers a reminder, when a card got no decision.
        const turn = (text: string) =>
            Effect.gen(function* () {
                // A summary that cannot be written must not end the run: its cards would wait for a decision
                // that no run makes. The memory stays long, and the next run tries the summary again.
                yield* compactIfLong(journal, state, limits).pipe(
                    withModel(llm.assessor),
                    Effect.catch((error) =>
                        Effect.logWarning(
                            "orchestrator memory was not summarized",
                            { error: modelFault(error).cause }
                        )
                    )
                );
                yield* run(spec, hooks, state, text).pipe(
                    withModel(llm.assessor),
                    // A person reads this in the activity list: the plain cause, not the error chain.
                    Effect.catch((error) =>
                        failAll(pending, modelFault(error).cause)
                    )
                );

                return yield* remindOrFail(pending);
            });

        const { deliver, notice } = yield* mailbox(journal, state, turn);

        const assess = candidateRequests({ pending, toolbox, deliver });

        return { assess, notice };
    })
);

/** The Assessor port on the orchestrator. */
export const OrchestratorAssessor = Layer.effect(
    Assessor,
    Effect.gen(function* () {
        const orchestrator = yield* Orchestrator;

        return { assess: orchestrator.assess };
    })
);
