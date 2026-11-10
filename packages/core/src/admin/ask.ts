// "Ask" in the operator's dashboard: a person's conversation with haumea. A message is a Trigger of the console
// Source (`packages/core/src/sources/console.ts`), so it takes the gate, the Eval and the Approvals as any message does; what
// haumea answers is what the outbox stored for the conversation. Nothing here decides or grants anything.
import { Effect, Layer } from "effect";
import { listedPerson } from "../core/policy/admission.ts";
import { PolicySource } from "../core/ports.ts";
import { CONSOLE, OPERATOR } from "../sources/console.ts";
import { Sources } from "../sources/registry.ts";
import { askActions, conversationOf } from "./ask-actions.ts";
import { askViews } from "./ask-views.ts";
import { routesOn } from "./route.ts";

const HOW_TO_ENABLE =
    'Ask is off. Add a Source of the kind "console" to `sources` in the config, such as "console": { "kind": "console" }, and a part for it in `policy.sources` with the operator on its allowed list: "console": { "allowed": [{ "id": "operator" }], "bots": [], "admission": {} }.';

const NOT_ALLOWED = (source: string) =>
    `haumea does not act on a message from the dashboard: put { "id": "${OPERATOR}" } on the allowed list of \`policy.sources.${source}\`.`;

/** The routes of Ask, for a dashboard that listens on `port`. */
export const askRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const policies = yield* PolicySource;
            const views = yield* askViews;
            const actions = yield* askActions;
            const route = routesOn(port);

            // The console Source of the config, if it has one. Its id is the config's.
            const source = (yield* Sources).instances.find(
                (instance) => instance.kind === CONSOLE && instance.enabled
            )?.id;

            const state = Effect.gen(function* () {
                if (source === undefined)
                    return { enabled: false, hint: HOW_TO_ENABLE };

                const allowed =
                    listedPerson(yield* policies.current, {
                        source,
                        id: OPERATOR,
                        human: true,
                    }) !== undefined;

                return allowed
                    ? { enabled: true, source }
                    : { enabled: true, source, hint: NOT_ALLOWED(source) };
            });

            const off = { done: false, why: HOW_TO_ENABLE };

            return Layer.mergeAll(
                route("GET", "/api/ask", () => state),
                route("GET", "/api/ask/conversations", () =>
                    source === undefined
                        ? Effect.succeed([])
                        : views.conversations(source)
                ),
                route("GET", "/api/ask/conversation", (query) =>
                    source === undefined
                        ? Effect.succeed(off)
                        : Effect.flatMap(conversationOf(query), (key) =>
                              views.conversation(source, key)
                          ).pipe(
                              Effect.orElseSucceed(() => ({
                                  error: "A conversation id is letters, digits, - and _.",
                              }))
                          )
                ),
                route("POST", "/api/ask/send", (query, request) =>
                    source === undefined
                        ? Effect.succeed(off)
                        : actions.send(source, query, request)
                ),
                route("POST", "/api/ask/approval", (query, request) =>
                    source === undefined
                        ? Effect.succeed(off)
                        : actions.answerApproval(source, query, request)
                )
            );
        })
    );
