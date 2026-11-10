// The route of a shared-secret webhook: the secret check, the id of a body, and the route that stores the Trigger.
import { createHash, timingSafeEqual } from "node:crypto";
import { Effect, Layer, Option, Schema } from "effect";
import {
    HttpIncomingMessage,
    HttpRouter,
    HttpServerRequest,
    HttpServerResponse,
} from "effect/http";
import type { Trigger } from "../core/models/trigger.ts";
import { bodyLimited } from "./body.ts";
import { Inbox } from "./inbox.ts";
import { routePath, type SourceInstance } from "./kind.ts";

/** Compare two secrets in constant time. An empty expected secret matches nothing. */
export const sameSecret = (given: string, expected: string): boolean => {
    const left = Buffer.from(given);
    const right = Buffer.from(expected);

    // An empty secret is no secret: nobody proves anything by sending nothing.
    return (
        right.length > 0 &&
        left.length === right.length &&
        timingSafeEqual(left, right)
    );
};

/** The id of an event without an `id` template: a hash of its body, the same for each redelivery. */
export const bodyId = (body: Schema.Json): string =>
    `body-${createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 32)}`;

/** The route of one webhook instance. It refuses a request without the shared secret. */
export const webhookRoutes = <S>(
    instance: SourceInstance<S>,
    secret: (settings: S) => string,
    header: string,
    toTrigger: (body: Schema.Json, at: string, fallbackId: string) => Trigger,
    path: string | undefined
) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const inbox = yield* Inbox;
            const route = path ?? `/sources/${instance.id}`;

            const handler = Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;

                const given = Option.fromNullishOr(
                    request.headers[header.toLowerCase()]
                );

                if (
                    Option.isNone(given) ||
                    !sameSecret(given.value, secret(instance.settings))
                ) {
                    return HttpServerResponse.empty({ status: 401 });
                }

                const body = yield* HttpIncomingMessage.schemaBodyJson(
                    Schema.Json
                )(request);

                const now = new Date();

                // The Trigger is stored before the sender gets 202.
                yield* inbox.admit(
                    toTrigger(
                        body,
                        now.toISOString(),
                        // Without an `id` template, the body is the identity: a redelivery is the same event.
                        bodyId(body)
                    )
                );

                return HttpServerResponse.empty({ status: 202 });
            }).pipe(
                Effect.catch(() =>
                    Effect.succeed(HttpServerResponse.empty({ status: 400 }))
                )
            );

            return HttpRouter.add(
                "POST",
                routePath(route),
                bodyLimited(handler)
            );
        })
    );
