// Owns the rule for what a plugin's Source fails with at its routes: the failure of the `routes` layer, and the
// route in the failure of two instances that share one, are redacted for the secrets of the owning plugin.
import { Effect, Exit, Layer } from "effect";
import { expect, it } from "vitest";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { collectingInbox } from "../../src/sources/inbox.ts";
import { SourceError } from "../../src/sources/kind.ts";
import { loadInstances } from "../../src/sources/registry.ts";
import { configured, secret } from "../support/plugin/redact.ts";

/** A plugin whose Source receives on a path made from its secret, with routes that fail with that secret. */
const plugins = () =>
    configured((h) =>
        h.configure({
            settings: h.Settings()(
                "private",
                h.Schema.Struct({ endpoint: h.Schema.String })
            ),
            make: ({ endpoint }) => ({
                sources: [
                    {
                        kind: "hook",
                        description: "A webhook",
                        load: (id: string) =>
                            Effect.succeed({
                                id,
                                kind: "hook",
                                notes: "A webhook",
                                route: `/hooks/${endpoint}`,
                                scope: () => ({
                                    listened: true,
                                    observed: true,
                                }),
                                routes: Layer.effectDiscard(
                                    Effect.fail(
                                        new SourceError({
                                            source: id,
                                            message: `cannot listen with ${endpoint}`,
                                        })
                                    )
                                ),
                            }),
                    },
                ],
            }),
        })
    );

const failureOf = <A>(exit: Exit.Exit<A, SourceError>): string =>
    Exit.isFailure(exit) ? JSON.stringify(exit.cause) : "no failure";

it("redacts the failure of a Source's routes for the secrets of its plugin", async () => {
    const [plugin] = await plugins();

    const [instance] = await Effect.runPromise(
        loadInstances({ one: { kind: "hook" } }, plugin!.sources)
    );

    const failure = failureOf(
        await Effect.runPromiseExit(
            Effect.scoped(
                Layer.build(
                    instance!.routes!.pipe(
                        Layer.provide(
                            Layer.mergeAll(
                                HttpRouter.layer,
                                collectingInbox([]),
                                FetchHttpClient.layer
                            )
                        )
                    )
                )
            )
        )
    );

    expect(failure).toContain(
        "cannot listen with [redacted:env:PRIVATE_ENDPOINT]"
    );
    expect(failure).not.toContain(secret);
});

it("redacts the route in the failure of two instances that receive on the same path, and keeps the route itself", async () => {
    const [plugin] = await plugins();
    const kinds = plugin!.sources;

    const [instance] = await Effect.runPromise(
        loadInstances({ one: { kind: "hook" } }, kinds)
    );

    // The route is the path the host listens on: a mark there would break the webhook.
    expect(instance?.route).toBe(`/hooks/${secret}`);

    const failure = failureOf(
        await Effect.runPromiseExit(
            loadInstances(
                { one: { kind: "hook" }, two: { kind: "hook" } },
                kinds
            )
        )
    );

    expect(failure).toContain(
        "The Sources one and two both receive on the path /hooks/[redacted:env:PRIVATE_ENDPOINT]."
    );
    expect(failure).not.toContain(secret);
});
