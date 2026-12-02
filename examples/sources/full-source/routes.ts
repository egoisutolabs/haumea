// Owns raw-body authentication and Inbox admission for signed case events.
import { createHmac } from "node:crypto";
import {
    bodyLimited,
    Inbox,
    notJson,
    routePath,
    sameSecret,
    type Trigger,
    wrongSecret,
} from "@haumea/core/plugin";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

const Event = Schema.Struct({
    id: Schema.NonEmptyString,
    action: Schema.optionalKey(
        Schema.Literals(["opened", "closed", "reopened"])
    ),
    case: Schema.NonEmptyString,
    text: Schema.String,
});

/** Capture the Inbox once; acknowledge only after it accepts the signed event. */
export const caseRoutes = (id: string, secret: string) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const inbox = yield* Inbox;

            const handler = Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                const raw = yield* request.text;

                const expected = createHmac("sha256", secret)
                    .update(raw)
                    .digest("hex");

                if (
                    !sameSecret(
                        request.headers["x-case-signature"] ?? "",
                        expected
                    )
                )
                    // The same short JSON sentence as every Source of haumea: 401 without a word of the cause.
                    return wrongSecret();

                const event = yield* Schema.decodeEffect(
                    Schema.fromJsonString(Event)
                )(raw);

                const thread = `${id}:case:${event.case}`;

                if (event.action === "closed") {
                    yield* inbox.threadClosed(
                        thread,
                        "closed",
                        new Date().toISOString()
                    );

                    return HttpServerResponse.empty({ status: 204 });
                }

                if (event.action === "reopened") {
                    yield* inbox.threadReopened(thread);

                    return HttpServerResponse.empty({ status: 204 });
                }

                const trigger: Trigger = {
                    id: `${id}:${event.id}`,
                    source: id,
                    threads: [thread],
                    actor: { source: id, id: "case-service", human: false },
                    scope: { row: "cases", observed: false },
                    text: event.text,
                    channels: [{ source: id, address: event.case }],
                    at: new Date().toISOString(),
                };

                yield* inbox.admit(trigger);

                return HttpServerResponse.empty({ status: 202 });
            }).pipe(Effect.catch(() => Effect.succeed(notJson())));

            return HttpRouter.add(
                "POST",
                routePath(`/hooks/${id}/cases`),
                bodyLimited(handler)
            );
        })
    );
