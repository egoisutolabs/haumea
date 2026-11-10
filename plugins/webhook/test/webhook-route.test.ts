// Tests of the webhook route: an event is read only with the shared secret, and is stored before the 202.
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { describe, expect, it } from "vitest";
import type { Trigger } from "@haumea/core/plugin";
import { MAX_BODY_BYTES } from "@haumea/core/plugin";
import { collectingInbox } from "@haumea/core/plugin";
import { WebhookKind } from "../src/index.ts";

const settings = {
    secret: "s3cret",
    thread: "{job.name}",
    text: "{job.name} #{build.number}: {build.status}",
};

const event = { job: { name: "api-build" }, build: { number: 412 } };

/** Post to the route of a webhook instance. The same `admitted` list can take several posts. */
const post = async (
    headers: Record<string, string>,
    body: string,
    admitted: Array<Trigger> = [],
    custom: Partial<{ header: string; path: string }> = {}
): Promise<{ status: number; admitted: ReadonlyArray<string> }> => {
    const loaded = await Effect.runPromise(
        WebhookKind.load("jenkins", { ...settings, ...custom })
    );

    const routes = Option.getOrThrow(Option.fromNullishOr(loaded.routes));

    const { handler, dispose } = HttpRouter.toWebHandler(
        routes.pipe(
            Layer.provide(
                Layer.mergeAll(collectingInbox(admitted), FetchHttpClient.layer)
            )
        ),
        { disableLogger: true }
    );

    const response = await handler(
        new Request(`http://haumea${custom.path ?? "/sources/jenkins"}`, {
            method: "POST",
            headers: { "content-type": "application/json", ...headers },
            body,
        })
    );

    await dispose();

    return { status: response.status, admitted: admitted.map((t) => t.id) };
};

describe("webhook route", () => {
    it("stores an event that carries the secret, and gives a second copy the same id", async () => {
        const admitted: Array<Trigger> = [];
        const headers = { "x-haumea-token": "s3cret" };

        expect(
            (await post(headers, JSON.stringify(event), admitted)).status
        ).toBe(202);

        const again = await post(headers, JSON.stringify(event), admitted);

        // The id comes from the body, so the Engine takes the redelivery for the event it has.
        expect(again.admitted).toHaveLength(2);
        expect(again.admitted[0]).toBe(again.admitted[1]);
        expect(again.admitted[0]).toMatch(/^jenkins:body-[0-9a-f]{32}$/);
    });

    it("refuses an event without the secret, with a wrong one, or with the secret in another header", async () => {
        const body = JSON.stringify(event);

        for (const headers of [
            {},
            { "x-haumea-token": "s3cre" },
            { "x-haumea-token": "" },
            { authorization: "s3cret" },
        ]) {
            expect(await post(headers, body)).toEqual({
                status: 401,
                admitted: [],
            });
        }
    });

    it("reads the secret from the configured header, on the configured path", async () => {
        const custom = { header: "X-Jenkins-Token", path: "/hooks/ci" };
        const body = JSON.stringify(event);

        expect(
            (await post({ "x-jenkins-token": "s3cret" }, body, [], custom))
                .status
        ).toBe(202);
        expect(
            (await post({ "x-haumea-token": "s3cret" }, body, [], custom))
                .status
        ).toBe(401);
    });

    it("answers 400 to a body that is not JSON, and stores nothing", async () => {
        expect(
            await post({ "x-haumea-token": "s3cret" }, "status=FAILURE")
        ).toEqual({ status: 400, admitted: [] });
    });

    it("does not read a body over the limit, even with the secret", async () => {
        const huge = JSON.stringify({ job: "x".repeat(MAX_BODY_BYTES + 10) });

        const result = await post({ "x-haumea-token": "s3cret" }, huge);

        expect(result.status).toBe(400);
        expect(result.admitted).toEqual([]);
    });
});
