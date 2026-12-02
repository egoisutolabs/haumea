// The check of the models at the start of `haumea serve`: each role's model is asked one time, before the public
// port opens. A model that does not answer does not stop the start: haumea must come up so that the dashboard can
// say what is wrong. Its health entry is `degraded` from the first second, so `/ready` answers 503 and the
// Overview shows the cause before any message arrives.
import { assessmentOf, HaumeaConfig } from "@haumea/core/app/config.ts";
import { answeringRedactor } from "@haumea/core/app/model-redactor.ts";
import { HealthBoard } from "@haumea/core/core/health.ts";
import { modelEndpoints } from "@haumea/core/llm/endpoints.ts";
import { reportStartCheck } from "@haumea/core/llm/health.ts";
import { Plugins } from "@haumea/core/plugins/load.ts";
import { Context, Effect, Layer, Schedule } from "effect";
import { askModels, ROLE_WORK, type ModelAnswer } from "../model-check.ts";

/** How long haumea waits before it asks a model again that did not answer at the start. */
const ASK_AGAIN = "30 seconds";

/** What the start found of the models: one sentence for each that does not work. */
export class ModelStart extends Context.Service<
    ModelStart,
    { readonly problems: ReadonlyArray<string> }
>()("haumea/ModelStart") {}

/** `The model that judges requests does not work: <why>`. */
const problemLine = (answer: ModelAnswer): string =>
    `${answer.roles
        .map((role) => ROLE_WORK[role])
        .join(" and ")
        .replace(
            /^t/,
            "T"
        )} ${answer.roles.length === 1 ? "does" : "do"} not work: ${answer.problem ?? ""}`;

/**
 * Ask each role's model one time and put the result on the health board. While a model does not answer, ask it
 * again every half minute, so that an idle haumea turns ready by itself when the endpoint is back.
 */
export const ModelStartCheck = Layer.effect(
    ModelStart,
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;
        const plugins = yield* Plugins;
        const board = yield* HealthBoard;

        const endpoints = modelEndpoints(
            { ...config.models, assessor: assessmentOf(config).model },
            plugins
        );

        const ask = Effect.promise(() =>
            askModels(endpoints, answeringRedactor(config, plugins))
        );

        const report = (answers: ReadonlyArray<ModelAnswer>) =>
            Effect.forEach(
                answers.flatMap((answer) =>
                    answer.roles.map((role) => [role, answer.problem] as const)
                ),
                ([role, problem]) =>
                    reportStartCheck(
                        role,
                        // The Overview shows it as a sentence of its own.
                        problem === undefined
                            ? undefined
                            : `${problem.slice(0, 1).toUpperCase()}${problem.slice(1)}`
                    ),
                { discard: true }
            ).pipe(Effect.provideService(HealthBoard, board));

        const first = yield* ask;

        yield* report(first);

        const failing = first.filter((answer) => answer.problem !== undefined);

        if (failing.length > 0)
            yield* ask.pipe(
                Effect.delay(ASK_AGAIN),
                Effect.tap((answers) =>
                    // Only the news that it works again: a failure of a real request has the better sentence.
                    report(
                        answers.filter((answer) => answer.problem === undefined)
                    )
                ),
                Effect.repeat({
                    schedule: Schedule.forever,
                    until: (answers) =>
                        answers.every((answer) => answer.problem === undefined),
                }),
                Effect.forkScoped
            );

        return { problems: failing.map(problemLine) };
    })
);
