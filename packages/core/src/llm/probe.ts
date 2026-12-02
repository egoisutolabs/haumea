// Owns the one tiny request that tells whether a role's model answers now: `haumea doctor` sends it through each
// role's model, a plugin's own model included, and prints the plain sentence when it fails.
import { Effect } from "effect";
import type { AiError, LanguageModel } from "effect/ai";
import { askedOf } from "../llm.ts";
import { type AskedModel, plainFailure } from "./health.ts";

/** How long the probe waits for an answer. */
export const PROBE_TIMEOUT = "30 seconds";

/** What a probe found: the model answered, or the sentence a person reads, with what to do. */
export type ModelProbe =
    | { readonly ok: true }
    | { readonly ok: false; readonly problem: string };

/** The fault of an error of the AI library, or nothing for any other failure. */
const isAiError = (error: unknown): error is AiError.AiError =>
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "AiError";

/**
 * Send one short request through a model and say whether it answered. It never fails: a failure is the same
 * plain sentence the health board shows for it. `asked` names the endpoint or the plugin for that sentence. The
 * request has no tools and asks for one word, so it costs a few tokens and changes nothing.
 */
export const probeModel = (
    model: LanguageModel.LanguageModel,
    asked: AskedModel = {}
): Effect.Effect<ModelProbe> =>
    model.generateText({ prompt: "Answer with the one word: ok" }).pipe(
        Effect.as<ModelProbe>({ ok: true }),
        Effect.timeoutOrElse({
            duration: PROBE_TIMEOUT,
            orElse: () =>
                Effect.succeed<ModelProbe>({
                    ok: false,
                    problem: `${asked.subject ?? "The model endpoint"} gave no answer in ${PROBE_TIMEOUT}. Check that it runs and is not overloaded.`,
                }),
        }),
        Effect.catch((error) =>
            Effect.succeed<ModelProbe>({
                ok: false,
                problem: isAiError(error)
                    ? plainFailure(error, asked)
                    : `${asked.subject ?? "The model endpoint"} failed: ${String(error).slice(0, 300)}`,
            })
        )
    );

/** Probe both roles of the model service, one after the other. */
export const probeModels = (models: {
    readonly worker: LanguageModel.LanguageModel;
    readonly assessor: LanguageModel.LanguageModel;
}): Effect.Effect<Readonly<Record<"worker" | "assessor", ModelProbe>>> =>
    Effect.all({
        worker: probeModel(models.worker, askedOf(models.worker)),
        assessor: probeModel(models.assessor, askedOf(models.assessor)),
    });
