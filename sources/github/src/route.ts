// The webhook route of a GitHub instance: the signature check first, then the Trigger or the Thread close into the
// inbox.
import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import {
    bodyLimited,
    Inbox,
    notJson,
    routePath,
    signatureMatches,
    type SourceInstance,
    wrongSecret,
} from "@haumea/core/plugin";
import type { GithubSettings } from "./settings.ts";
import { pullClosed, pullReopened, toTrigger } from "./trigger.ts";

/** Whether `signature` (`sha256=<hex>`) is the HMAC of `body` with the secret. Constant time. */
export const validSignature = (
    secret: string,
    body: string,
    signature: string
): boolean =>
    // An empty secret matches nothing: anyone can compute its HMAC.
    signatureMatches({
        algorithm: "sha256",
        secret,
        payload: body,
        signature,
        prefix: "sha256=",
    });

/**
 * The webhook route of one instance. It checks the signature on the raw body before it reads anything, and
 * stores the Trigger before GitHub gets 202. An event that haumea does not read gets 204.
 */
export const routes = (instance: SourceInstance<GithubSettings>) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const inbox = yield* Inbox;

            const handler = Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                const raw = yield* request.text;

                const signature = request.headers["x-hub-signature-256"] ?? "";

                if (
                    !validSignature(
                        instance.settings.webhookSecret,
                        raw,
                        signature
                    )
                )
                    return wrongSecret();

                const body = yield* Schema.decodeUnknownEffect(
                    Schema.fromJsonString(Schema.Json)
                )(raw);

                const delivery = {
                    event: request.headers["x-github-event"] ?? "",
                    body,
                };

                // A closed pull request is a fact for the Tickets that follow it, not a Trigger.
                const closed = pullClosed(delivery, instance);

                if (Option.isSome(closed)) {
                    yield* inbox.threadClosed(
                        closed.value.threadKey,
                        closed.value.outcome,
                        closed.value.at
                    );

                    return HttpServerResponse.empty({ status: 202 });
                }

                const reopened = pullReopened(delivery, instance);

                if (Option.isSome(reopened)) {
                    yield* inbox.threadReopened(reopened.value);

                    return HttpServerResponse.empty({ status: 202 });
                }

                const trigger = toTrigger(delivery, instance);

                if (Option.isNone(trigger))
                    return HttpServerResponse.empty({ status: 204 });

                yield* inbox.admit(trigger.value);

                return HttpServerResponse.empty({ status: 202 });
            }).pipe(Effect.catch(() => Effect.succeed(notJson())));

            return HttpRouter.add(
                "POST",
                routePath(instance.settings.path ?? `/sources/${instance.id}`),
                bodyLimited(handler)
            );
        })
    );
