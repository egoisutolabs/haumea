// The model assessor: one stateless model call per candidate, answered through one `assessment` tool call.
import { readFileSync } from "node:fs";
import { Context, Effect, Layer, Schema } from "effect";
import { LanguageModel, Prompt, Tool, Toolkit } from "effect/ai";
import { Assessor, AssessorError, type Candidate } from "../core/ports.ts";
import { assessmentExpired, Llm, withModel } from "../llm.ts";
import { modelFault } from "../llm/health.ts";
import { connectedSystems, Toolbox } from "../tools/mcp.ts";
import {
    candidateCard,
    decodeAssessment,
    assessmentFields,
} from "./assessment.ts";

const AssessmentTool = Tool.make("assessment", {
    description: "Record the assessment of the candidate.",
    parameters: Schema.Struct(assessmentFields),
});

const AssessmentToolkit = Toolkit.make(AssessmentTool);

/** The settings of the model assessor: its prompt file, and how many times to ask again. */
export class ModelAssessorSettings extends Context.Service<
    ModelAssessorSettings,
    { readonly prompt: string; readonly retries: number }
>()("haumea/ModelAssessorSettings") {}

/** The Assessor port, implemented with one `LanguageModel` call. */
export const ModelAssessor = Layer.effect(
    Assessor,
    Effect.gen(function* () {
        const llm = yield* Llm;
        const toolbox = yield* Toolbox;

        const settings = yield* ModelAssessorSettings;
        const path = settings.prompt;

        const system = readFileSync(path, "utf8");

        const assess = (candidate: Candidate) =>
            Effect.gen(function* () {
                const response = yield* LanguageModel.generateText({
                    prompt: Prompt.make([
                        { role: "system", content: system },
                        {
                            role: "user",
                            content: candidateCard(
                                candidate,
                                connectedSystems(toolbox.tools)
                            ),
                        },
                    ]),
                    toolkit: AssessmentToolkit,
                    // Claude Opus 5.5 and Sonnet 5.5 refuse a forced tool call with a 400, through LiteLLM too.
                    // The prompt asks for the call; a reply without it ends the Eval as `unavailable`.
                    toolChoice: "auto",
                    disableToolCallResolution: true,
                    // The host decodes the arguments itself, at this trust boundary.
                    toolCallValidation: "deferred",
                }).pipe(
                    withModel(llm.assessor),
                    // A person reads this in the activity list: the plain cause, not the error chain.
                    Effect.mapError(
                        (error) =>
                            new AssessorError({
                                message: modelFault(error).cause,
                            })
                    )
                );

                const call = response.toolCalls[0];

                if (call === undefined) {
                    return yield* new AssessorError({
                        message: "The model did not call the assessment tool.",
                    });
                }

                return yield* Schema.decodeUnknownEffect(Schema.Json)(
                    call.params
                ).pipe(
                    Effect.mapError(
                        () =>
                            new AssessorError({
                                message:
                                    "The model's assessment was not in the form haumea asked for.",
                            })
                    ),
                    Effect.flatMap(decodeAssessment)
                );
            }).pipe(Effect.retry({ times: settings.retries }));

        return { assess, expired: assessmentExpired(llm.assessor) };
    })
);
