// How haumea authenticates to the GitHub API: the App's JWT, and the token of the configured auth.
import { createSign } from "node:crypto";
import { Clock, Effect, Option, Ref, Schema } from "effect";
import {
    type HttpClient,
    HttpClientRequest,
    HttpIncomingMessage,
} from "effect/http";
import type { GithubAuth } from "./settings.ts";

/** The JWT that authenticates as the App itself: RS256, valid for nine minutes, back-dated one for clock skew. */
export const appJwt = (
    appId: string,
    privateKey: string,
    nowSeconds: number
): string => {
    const part = (value: Readonly<Record<string, string | number>>) =>
        Buffer.from(JSON.stringify(value)).toString("base64url");

    const unsigned = `${part({ alg: "RS256", typ: "JWT" })}.${part({
        iat: nowSeconds - 60,
        exp: nowSeconds + 9 * 60,
        iss: appId,
    })}`;

    const signature = createSign("RSA-SHA256")
        .update(unsigned)
        .sign(privateKey.replace(/\\n/g, "\n"), "base64url");

    return `${unsigned}.${signature}`;
};

const InstallationToken = Schema.Struct({
    token: Schema.String,
    expires_at: Schema.String,
});

interface CachedToken {
    readonly value: string;
    readonly expiresAt: number;
}

/** The headers of each call to the GitHub API. */
export const API_HEADERS = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "haumea",
};

/**
 * The token of the configured auth, as an Effect to run before each call: the personal access token, or the
 * App's installation token, cached until five minutes before it expires. `api` is the API URL, `http` a client
 * that fails on a status that is not 2xx.
 */
export const accessTokenOf = (
    auth: GithubAuth,
    api: string,
    http: HttpClient.HttpClient
) =>
    Effect.gen(function* () {
        const cache = yield* Ref.make(Option.none<CachedToken>());

        const installationToken = (
            auth: Extract<GithubAuth, { type: "app" }>
        ) =>
            Effect.gen(function* () {
                const now = yield* Clock.currentTimeMillis;
                const cached = yield* Ref.get(cache);

                if (Option.isSome(cached) && cached.value.expiresAt > now)
                    return cached.value.value;

                const jwt = appJwt(
                    auth.appId,
                    auth.privateKey,
                    Math.floor(now / 1000)
                );

                const response = yield* http.execute(
                    HttpClientRequest.post(
                        `${api}/app/installations/${auth.installationId}/access_tokens`
                    ).pipe(
                        HttpClientRequest.setHeaders(API_HEADERS),
                        HttpClientRequest.bearerToken(jwt)
                    )
                );

                const body =
                    yield* HttpIncomingMessage.schemaBodyJson(
                        InstallationToken
                    )(response);

                // Refresh five minutes before the token expires.
                const token: CachedToken = {
                    value: body.token,
                    expiresAt: Date.parse(body.expires_at) - 5 * 60 * 1000,
                };

                yield* Ref.set(cache, Option.some(token));

                return token.value;
            });

        return auth.type === "token"
            ? Effect.succeed(auth.token)
            : installationToken(auth);
    });
