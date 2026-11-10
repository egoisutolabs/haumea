// What a person sends in Ask: a message, or the answer to an Approval. Each one becomes a Trigger of the console Source.
import { randomUUID } from "node:crypto";
import { Clock, Effect, Schema } from "effect";
import type { HttpServerRequest } from "effect/http";
import { consoleTrigger } from "../sources/console.ts";
import { Inbox } from "../sources/inbox.ts";
import { outcome } from "./route.ts";

/** The most characters of one message a person sends. */
const MESSAGE_CHARS = 8000;

const Conversation = Schema.String.check(
    Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/)
);

const Sent = Schema.Struct({ text: Schema.String });

const Answered = Schema.Struct({
    approvalId: Schema.String,
    verdict: Schema.Literals(["approve", "deny"]),
});

/** The conversation that a request names in its query. It fails when the id is not a valid one. */
export const conversationOf = (query: URLSearchParams) =>
    Schema.decodeUnknownEffect(Conversation)(query.get("id"));

const body = <A>(
    request: HttpServerRequest.HttpServerRequest,
    schema: Schema.Codec<A, unknown>
) => Effect.flatMap(request.json, Schema.decodeUnknownEffect(schema));

/** Make the actions. `source` is the id of the console Source. */
export const askActions = Effect.gen(function* () {
    const inbox = yield* Inbox;

    /** Admit a person's message to a conversation. */
    const send = (
        source: string,
        query: URLSearchParams,
        request: HttpServerRequest.HttpServerRequest
    ) =>
        Effect.gen(function* () {
            const key = yield* conversationOf(query);

            const text = (yield* body(request, Sent)).text.trim();

            if (text === "" || text.length > MESSAGE_CHARS)
                return outcome(
                    false,
                    `A message has 1 to ${MESSAGE_CHARS} characters.`
                );

            const id = randomUUID();

            // Stored before the answer, as every Source does: the page shows it from the record.
            yield* inbox.admit(
                consoleTrigger({
                    source,
                    conversation: key,
                    id,
                    text,
                    at: new Date(yield* Clock.currentTimeMillis).toISOString(),
                })
            );

            return { done: true, id: `${source}:${id}` };
        }).pipe(
            Effect.orElseSucceed(() =>
                outcome(false, "The message could not be read.")
            )
        );

    /** Admit a person's answer to an Approval of a conversation. */
    const answerApproval = (
        source: string,
        query: URLSearchParams,
        request: HttpServerRequest.HttpServerRequest
    ) =>
        Effect.gen(function* () {
            const key = yield* conversationOf(query);
            const answer = yield* body(request, Answered);

            // The answer is a Trigger with the verdict, as a card click in Teams is: the Engine
            // checks that an allowed person answers, in a conversation of the request.
            yield* inbox.admit(
                consoleTrigger({
                    source,
                    conversation: key,
                    id: randomUUID(),
                    text: `${answer.verdict} ${answer.approvalId}`,
                    at: new Date(yield* Clock.currentTimeMillis).toISOString(),
                    approval: answer,
                })
            );

            return { done: true };
        }).pipe(
            Effect.orElseSucceed(() =>
                outcome(false, "The answer could not be read.")
            )
        );

    return { send, answerApproval };
});
