// The route of a Teams instance: it verifies the Bot Framework token, then stores the activity's Trigger.
import { Effect, Layer, Option, Schema } from "effect";
import { Signature, SecureRandom } from "effect/crypto";
import {
    HttpIncomingMessage,
    HttpRouter,
    HttpServerRequest,
    HttpServerResponse,
} from "effect/http";
import { Jwks, Jwt } from "effect/jose";
import { bodyLimited } from "@haumea/core/plugin";
import { Inbox } from "@haumea/core/plugin";
import {
    routePath,
    SourceError,
    type SourceInstance,
} from "@haumea/core/plugin";
import { Activity, toTrigger } from "./activity.ts";
import type { TeamsSettings } from "./settings.ts";

const BOT_FRAMEWORK_KEYS = "https://login.botframework.com/v1/.well-known/keys";
const BOT_FRAMEWORK_ISSUER = "https://api.botframework.com";

/** The claim that binds a token to the service URL of the activity it carries. */
const BotClaims = Schema.Struct({ serviceUrl: Schema.String });

/** The Bot Framework signing keys and the signature check. */
const BotAuth = Layer.mergeAll(
    Jwks.layerRemote({ url: BOT_FRAMEWORK_KEYS, timeToLive: "1 hour" }),
    Signature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto))
);

/**
 * The route that receives the activities of one instance. It verifies the Bot Framework token before it reads
 * the body, and refuses any request that does not verify. The keys are fetched one time for the instance.
 */
export const routes = (instance: SourceInstance<TeamsSettings>) =>
    Layer.unwrap(
        Effect.gen(function* () {
            // Services are captured when the route is built, so the handler needs nothing per request.
            const inbox = yield* Inbox;

            const auth = yield* Layer.build(BotAuth).pipe(
                Effect.mapError(
                    (error) =>
                        new SourceError({
                            source: instance.id,
                            message: String(error),
                        })
                )
            );

            const handler = Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                const header = request.headers["authorization"] ?? "";

                const token = header.startsWith("Bearer ")
                    ? header.slice("Bearer ".length)
                    : "";

                const verified = yield* Jwt.verifyWithKeySet(BotClaims, token, {
                    issuer: BOT_FRAMEWORK_ISSUER,
                    audience: instance.settings.appId,
                    algorithms: ["RS256"],
                    clockTolerance: "5 minutes",
                }).pipe(Effect.provide(auth), Effect.option);

                if (Option.isNone(verified))
                    return HttpServerResponse.empty({ status: 401 });

                const activity =
                    yield* HttpIncomingMessage.schemaBodyJson(Activity)(
                        request
                    );

                if (verified.value.claims.serviceUrl !== activity.serviceUrl) {
                    return HttpServerResponse.empty({ status: 401 });
                }

                const trigger = toTrigger(activity, instance);

                // The Trigger is stored before Teams gets 202.
                if (Option.isSome(trigger)) yield* inbox.admit(trigger.value);

                return HttpServerResponse.empty({ status: 202 });
            }).pipe(
                Effect.catch(() =>
                    Effect.succeed(HttpServerResponse.empty({ status: 400 }))
                )
            );

            return HttpRouter.add(
                "POST",
                pathOf(instance),
                bodyLimited(handler)
            );
        })
    );

const pathOf = (instance: SourceInstance<TeamsSettings>) =>
    routePath(instance.settings.path ?? `/sources/${instance.id}`);
