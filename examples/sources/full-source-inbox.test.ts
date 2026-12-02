// Owns admission acknowledgement and bound-case lifecycle checks with a controlled Inbox.
import { createHmac } from "node:crypto";
import {
    Inbox,
    collectingInbox,
    type ThreadClose,
    type Trigger,
} from "@haumea/core/plugin";
import { loadPlugin, run } from "@haumea/core/testing";
import { Effect, Layer } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { expect, it } from "vitest";

const settings = {
    secret: "signing-key",
    endpoint: "https://cases.test/replies",
};

const routes = async (inbox: Layer.Layer<Inbox>) => {
    const plugin = await run(
        loadPlugin(new URL("./full-source/index.ts", import.meta.url))
    );

    const kind = plugin.sources[0];

    if (kind === undefined) throw new Error("Missing case Source.");
    const source = await Effect.runPromise(kind.load("ops", settings));

    if (source.routes === undefined) throw new Error("Missing case route.");

    return HttpRouter.toWebHandler(
        source.routes.pipe(
            Layer.provide(Layer.merge(inbox, FetchHttpClient.layer))
        ),
        {
            disableLogger: true,
        }
    );
};

const request = (action: string) => {
    const body = JSON.stringify({
        id: "event-9",
        case: "42",
        action,
        text: "Case changed.",
    });

    return new Request("http://haumea.test/hooks/ops/cases", {
        method: "POST",
        body,
        headers: {
            "content-type": "application/json",
            "x-case-signature": createHmac("sha256", settings.secret)
                .update(body)
                .digest("hex"),
        },
    });
};

it("reports signed closes and reopenings for the bound Thread without admitting new work", async () => {
    const admitted: Trigger[] = [];
    const closes: ThreadClose[] = [];
    const reopened: string[] = [];

    const { handler, dispose } = await routes(
        collectingInbox(admitted, closes, reopened)
    );

    try {
        expect((await handler(request("closed"))).status).toBe(204);
        expect((await handler(request("reopened"))).status).toBe(204);
        expect(admitted).toEqual([]);
        expect(closes).toEqual([
            {
                threadKey: "ops:case:42",
                outcome: "closed",
                at: expect.any(String),
            },
        ]);
        expect(reopened).toEqual(["ops:case:42"]);
    } finally {
        await dispose();
    }
});

it("does not acknowledge an admission until the Inbox finishes storing it", async () => {
    const entered = Promise.withResolvers<void>();
    const stored = Promise.withResolvers<void>();

    const { handler, dispose } = await routes(
        Layer.succeed(Inbox, {
            admit: () =>
                Effect.promise(async () => {
                    entered.resolve();
                    await stored.promise;
                }),
            threadClosed: () => Effect.void,
            threadReopened: () => Effect.void,
        })
    );

    let answered = false;

    const response = handler(request("opened")).then((value) => {
        answered = true;

        return value;
    });

    try {
        await entered.promise;
        expect(answered).toBe(false);
        stored.resolve();
        expect((await response).status).toBe(202);
    } finally {
        stored.resolve();
        await response;
        await dispose();
    }
});
