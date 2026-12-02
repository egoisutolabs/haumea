// Owns the route of a simple Source: one request is read into plain values, checked for who sent it,
// given to `receive`, and each answer is stored through the Inbox before the sender gets its status.
import { createHash } from "node:crypto";
import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { bodyLimited } from "../../sources/body.ts";
import { Inbox } from "../../sources/inbox.ts";
import { routePath, type SourceInstance } from "../../sources/kind.ts";
import { REFUSALS, refusal, unreadBody } from "../../sources/refusal.ts";
import { bodyId } from "../../sources/secret-route.ts";
import { causeText, ran } from "../work.ts";
import { admitted, checkedAnswers } from "./admit.ts";
import type { Redactor } from "../redact.ts";
import type { ROUTE_METHODS, SimpleSource } from "./definition.ts";
import type { PluginRespond } from "./event.ts";
import { sharedSecret, type PluginRequest } from "./verify.ts";

/** The header of the shared secret of a kind without `verify`. */
export const SECRET_HEADER = "x-haumea-token";

/** The path an instance receives on: the kind's `route.path` with the id in place of `<id>`, or `/sources/<id>`. */
export const instanceRoute = <S>(
    source: SimpleSource<S>,
    id: string
): `/${string}` =>
    routePath((source.route?.path ?? "/sources/<id>").replaceAll("<id>", id));

const parsed = (raw: string): Option.Option<Schema.Json> =>
    Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))(raw);

/** A body with a content type of its own, such as a form, is not JSON and is no fault. */
const expectsJson = (headers: Readonly<Record<string, string>>): boolean => {
    const type = headers["content-type"];

    return type === undefined || type.includes("json");
};

/** The id of an answer that has none: the body's hash, and the answer's place when a request holds several. */
const fallbackId = (
    request: PluginRequest,
    index: number,
    count: number
): string => {
    const id =
        request.body === undefined
            ? `body-${createHash("sha256").update(request.rawBody).digest("hex").slice(0, 32)}`
            : bodyId(request.body);

    return count > 1 ? `${id}-${index}` : id;
};

/** What the sender gets when every answer is stored: the plugin's own response, or 202. */
const response = (respond: PluginRespond["respond"] | undefined) => {
    if (respond === undefined) return HttpServerResponse.empty({ status: 202 });

    const options = { status: respond.status, headers: respond.headers ?? {} };

    if (respond.body === undefined) return HttpServerResponse.empty(options);

    return typeof respond.body === "string"
        ? HttpServerResponse.text(respond.body, options)
        : HttpServerResponse.jsonUnsafe(respond.body, options);
};

/** Build the route of a simple Source. `redact` removes the plugin's secrets from what the sender is told. */
export const routes = <S>(
    source: SimpleSource<S>,
    instance: SourceInstance<S>,
    redact: Redactor
) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const inbox = yield* Inbox;
            const said = (text: string) => redact(text).slice(0, 500);

            const verify =
                source.verify ??
                sharedSecret<S>({
                    header: SECRET_HEADER,
                    secret: (settings) => source.secret?.(settings) ?? "",
                });

            const handle = (request: PluginRequest, json: boolean) =>
                Effect.gen(function* () {
                    // A check that fails accepted nothing. Its words stay in the log: the sender is not known yet.
                    const verdict = yield* ran(() =>
                        verify(request, instance.settings)
                    ).pipe(
                        Effect.catch((failure) =>
                            Effect.as(
                                Effect.logWarning(
                                    `The ${source.kind} Source ${instance.id} could not check a request: ${said(causeText(failure))}`
                                ),
                                false
                            )
                        )
                    );

                    if (verdict !== true)
                        return refusal(
                            401,
                            typeof verdict === "string" && verdict !== ""
                                ? said(verdict)
                                : REFUSALS.secret
                        );

                    if (!json) return refusal(400, REFUSALS.body);

                    const receive = source.receive;

                    const made =
                        receive === undefined
                            ? undefined
                            : yield* ran(() =>
                                  receive(
                                      request.body,
                                      instance.settings,
                                      request
                                  )
                              );

                    const checked = checkedAnswers(source, made);

                    if (checked._tag === "Failure") {
                        const text = `The ${source.kind} Source ${instance.id} answered something haumea cannot use from \`receive\`: ${said(checked.failure)}`;

                        yield* Effect.logWarning(text);

                        return refusal(400, text);
                    }

                    // Each answer is stored before the sender is told: 202 means "durably received".
                    for (const [index, one] of checked.success.entries())
                        yield* admitted(inbox, source, instance.id, one, {
                            id: fallbackId(
                                request,
                                index,
                                checked.success.length
                            ),
                            at: request.receivedAt,
                        });

                    return response(
                        checked.success.find((one) => one._tag === "respond")
                            ?.value
                    );
                }).pipe(
                    Effect.catch((failure) => {
                        const text = `The ${source.kind} Source ${instance.id} failed on a request: ${said(causeText(failure))}`;

                        return Effect.as(
                            Effect.logWarning(text),
                            refusal(400, text)
                        );
                    })
                );

            const handler = Effect.gen(function* () {
                const incoming = yield* HttpServerRequest.HttpServerRequest;
                const rawBody = yield* incoming.text;
                const url = new URL(incoming.url, "http://haumea.invalid");
                const body = parsed(rawBody);

                return yield* handle(
                    {
                        method: incoming.method,
                        path: url.pathname,
                        query: Object.fromEntries(url.searchParams),
                        headers: { ...incoming.headers },
                        rawBody,
                        body: Option.getOrUndefined(body),
                        receivedAt: new Date().toISOString(),
                    },
                    rawBody === "" ||
                        Option.isSome(body) ||
                        !expectsJson(incoming.headers)
                );
            }).pipe(
                // A body over the size limit is 413 with its own sentence; any other read that failed is 400.
                Effect.catch((failure) =>
                    Effect.succeed(
                        unreadBody(failure, () =>
                            refusal(400, "The request could not be read.")
                        )
                    )
                )
            );

            const path = instanceRoute(source, instance.id);

            const add = (method: (typeof ROUTE_METHODS)[number]) =>
                HttpRouter.add(method, path, bodyLimited(handler));

            const [first = "POST", ...more] = source.route?.methods ?? [];

            return more.reduce(
                (all, method) => Layer.merge(all, add(method)),
                add(first)
            );
        })
    );
