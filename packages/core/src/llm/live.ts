// Owns the live preview of an endpoint's model turn: the request streams when a person can watch it, the text
// pieces pass the answering model's redactor and go to the live text, and the caller still gets one final
// response put together from the parts of the stream. Nothing runs from a partial answer.
import { Effect, Stream } from "effect";
import { AiError, LanguageModel, Response, type Tool } from "effect/ai";
import { type LiveTarget, LiveTurn } from "../agent/live-text.ts";
import type { Redactor } from "../plugins/redact.ts";
import { redactModelError } from "./redact.ts";

// The writer of one model turn's live text: each piece passes the answering model's redactor first.

/** The writer of one turn. `write` adds text, `restart` empties the text, `close` ends the turn. */
export interface LiveWriter {
    readonly write: (delta: string) => void;
    readonly restart: () => void;
    readonly close: () => void;
}

/**
 * Start the live text of one turn. The redactor runs on the whole text of the turn, not on one piece: a secret
 * that arrives in two pieces is still found. When that happens the shown text is replaced, so the whole secret
 * is never shown. After `close` a late `write` does nothing.
 */
export const liveWriter = (
    target: LiveTarget,
    redact: Redactor
): LiveWriter => {
    const { texts, key } = target;
    let raw = "";
    let shown = "";
    let open = true;

    texts.begin(key);

    return {
        write: (delta) => {
            if (!open || delta === "") return;

            raw += delta;

            const safe = redact(raw);

            if (safe.startsWith(shown))
                texts.append(key, safe.slice(shown.length));
            else {
                texts.begin(key);
                texts.append(key, safe);
            }

            shown = safe;
        },
        restart: () => {
            raw = "";
            shown = "";

            if (open) texts.begin(key);
        },
        close: () => {
            if (open) texts.end(key);

            open = false;
        },
    };
};

// The final response of a streamed model turn: the parts of the stream put together as one finished answer.

interface Open {
    readonly index: number;
    readonly kind: "text" | "reasoning";
    readonly metadata: Response.ReasoningStartPart["metadata"];
    text: string;
}

/**
 * The parts of a finished answer, as the call without a stream gives them: each run of text pieces is one text
 * part, and a tool call, the usage and the finish reason are the stream's own final parts. A text part carries no
 * metadata, as in the answer without a stream; reasoning keeps the metadata it started with, which names the
 * field the provider wants it back in. The answer is nothing when the stream is not whole: it has an error part,
 * a text that did not end, or no finish part. Such a stream must not be used.
 */
export const finishedParts = <
    Tools extends Record<string, Tool.Any>,
    Mode extends Response.ToolParametersMode,
>(
    parts: ReadonlyArray<Response.StreamPart<Tools, Mode>>
): Array<Response.Part<Tools, Mode>> | undefined => {
    const out: Array<Response.Part<Tools, Mode> | undefined> = [];
    const open = new Map<string, Open>();
    let finished = false;

    const add = (kind: Open["kind"], id: string, delta: string) => {
        const active = open.get(`${kind}:${id}`);

        if (active !== undefined) active.text += delta;
    };

    const close = (kind: Open["kind"], id: string) => {
        const active = open.get(`${kind}:${id}`);

        if (active === undefined) return;
        open.delete(`${kind}:${id}`);
        out[active.index] =
            kind === "text"
                ? Response.makePart("text", { text: active.text })
                : Response.makePart("reasoning", {
                      text: active.text,
                      metadata: active.metadata,
                  });
    };

    for (const part of parts) {
        switch (part.type) {
            case "text-start":
            case "reasoning-start": {
                const kind = part.type === "text-start" ? "text" : "reasoning";

                open.set(`${kind}:${part.id}`, {
                    index: out.length,
                    kind,
                    metadata: part.metadata,
                    text: "",
                });
                out.push(undefined);
                break;
            }

            case "text-delta":
                add("text", part.id, part.delta);
                break;

            case "reasoning-delta":
                add("reasoning", part.id, part.delta);
                break;

            case "text-end":
                close("text", part.id);
                break;

            case "reasoning-end":
                close("reasoning", part.id);
                break;

            // The arguments of a tool call as they arrive. Only the whole call of the stream's end counts.
            case "tool-params-start":
            case "tool-params-delta":
            case "tool-params-end":
                break;

            case "error":
                return undefined;

            default:
                finished ||= part.type === "finish";
                out.push(part);
        }
    }

    if (!finished || open.size > 0) return undefined;

    return out.flatMap((part) => (part === undefined ? [] : [part]));
};

// The live model of an endpoint.

type Options = Parameters<LanguageModel.LanguageModel["generateText"]>[0];

const BROKEN = new AiError.AiError({
    module: "haumea",
    method: "streamText",
    reason: new AiError.InvalidOutputError({
        description: "The model's stream ended before the answer was whole.",
    }),
});

const said = <E>(error: E, redact: Redactor): string =>
    (AiError.isAiError(error)
        ? redactModelError(error, redact).message
        : redact(String(error))
    ).slice(0, 500);

/**
 * `model` with a live preview. A request under a `LiveTurn` uses the model's stream: each text piece passes
 * `redact` and joins the live text, and the answer is put together from the whole stream, so the caller gets the
 * same response as without a stream and the usage is counted one time. A stream that fails or is not whole is
 * dropped: the same request runs again without a stream, with one log line and no error for the agent. An
 * endpoint that refuses a stream but answers the plain request is not asked to stream again in this process.
 * Without a `LiveTurn` nothing changes: the assessor and the helper agents do not stream, since nobody watches
 * them live.
 */
export const liveModel = (
    model: LanguageModel.LanguageModel,
    redact: Redactor
): LanguageModel.LanguageModel => {
    let refused = false;

    const streamed = (options: Options) =>
        Effect.gen(function* () {
            const target = yield* LiveTurn;

            if (target === undefined || refused)
                return yield* model.generateText(options);

            const writer = liveWriter(target, redact);
            let started = false;

            return yield* model.streamText(options).pipe(
                Stream.tap((part) =>
                    Effect.sync(() => {
                        started = true;

                        if (part.type === "text-delta")
                            writer.write(part.delta);
                    })
                ),
                Stream.runCollect,
                Effect.flatMap((parts) => {
                    const whole = finishedParts(parts);

                    return whole === undefined
                        ? Effect.fail(BROKEN)
                        : Effect.succeed(
                              new LanguageModel.GenerateTextResponse(whole)
                          );
                }),
                Effect.catch((error) => {
                    // A failure before the first piece that cannot pass: the endpoint may not stream at all.
                    const unsupported =
                        !started &&
                        !(AiError.isAiError(error) && error.isRetryable);

                    writer.restart();

                    return Effect.logInfo(
                        "model stream failed, the turn runs without it",
                        { error: said(error, redact) }
                    ).pipe(
                        Effect.andThen(model.generateText(options)),
                        Effect.tap(() =>
                            Effect.sync(() => {
                                refused ||= unsupported;
                            })
                        )
                    );
                }),
                Effect.ensuring(Effect.sync(writer.close))
            );
        });

    return {
        ...model,
        // SAFETY: the options pass through unchanged, and the answer holds the model's own final parts, so
        // each overload keeps its types.
        generateText: streamed as LanguageModel.LanguageModel["generateText"],
    };
};
