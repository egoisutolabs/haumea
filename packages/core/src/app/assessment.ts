// The choice of assessor, from `assessment.implementation`: the orchestrator (the default), or one model call per candidate.
import { Context, Effect, Layer } from "effect";
import type { Journal } from "../agent/journal.ts";
import {
    ModelAssessor,
    type ModelAssessorSettings,
} from "../assessor/model.ts";
import { NOTICE } from "../core/engine.ts";
import { handlers } from "../core/handlers.ts";
import type { Assessor, Channels, Store } from "../core/ports.ts";
import type { Llm } from "../llm.ts";
import type { Toolbox } from "../tools/mcp.ts";
import {
    Orchestrator,
    OrchestratorAssessor,
    OrchestratorLive,
    type OrchestratorSettings,
} from "../orchestrator/orchestrator.ts";
import { assessmentOf, HaumeaConfig } from "./config.ts";

/** Facts for the assessor's memory, such as how a Ticket ended. The stateless assessor drops them. */
export class Notices extends Context.Service<
    Notices,
    { readonly notice: (text: string) => Effect.Effect<void> }
>()("haumea/Notices") {}

const OrchestratorNotices = Layer.effect(
    Notices,
    Effect.gen(function* () {
        const orchestrator = yield* Orchestrator;

        return { notice: orchestrator.notice };
    })
);

/** What either assessor needs from the rest of the app. */
type AssessorNeeds =
    | Llm
    | Toolbox
    | Store
    | Journal
    | Channels
    | ModelAssessorSettings
    | OrchestratorSettings;

/** The Assessor port and the Notices for the configured choice. */
export const AssessorLive = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;

        const model: Layer.Layer<Assessor | Notices, never, AssessorNeeds> =
            Layer.mergeAll(
                ModelAssessor,
                Layer.succeed(Notices, { notice: () => Effect.void })
            );

        const orchestrator: Layer.Layer<
            Assessor | Notices,
            never,
            AssessorNeeds
        > = Layer.mergeAll(OrchestratorAssessor, OrchestratorNotices).pipe(
            Layer.provide(OrchestratorLive)
        );

        return assessmentOf(config).implementation === "model"
            ? model
            : orchestrator;
    })
);

/** The handler of the `notice` effect: the facts go to the assessor in their order. */
export const noticeHandlers = Effect.gen(function* () {
    const notices = yield* Notices;

    return handlers({
        effects: {
            [NOTICE]: { run: (text) => notices.notice(text), ordered: true },
        },
    });
});
