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
    custom: Partial<{ header: string; path: string; text: string }> = {}
): Promise<{
    status: number;
    admitted: ReadonlyArray<string>;
    body: string;
}> => {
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

    const text = await response.text();

    await dispose();

    return {
        status: response.status,
        admitted: admitted.map((t) => t.id),
        body: text,
    };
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
            expect(await post(headers, body)).toMatchObject({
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

    it("refuses a body that fills no field of the thread or the text template, and names the template", async () => {
        const admitted: Array<Trigger> = [];

        const result = await post(
            { "x-haumea-token": "s3cret" },
            JSON.stringify({ other: "x" }),
            admitted
        );

        // An event with no Thread and no text would be judged and tell nobody why it is empty.
        expect(result.status).toBe(422);
        expect(admitted).toEqual([]);

        const { error } = JSON.parse(result.body);

        expect(error).toContain(
            'The template `thread` ("{job.name}") found none of its fields in the body.'
        );
        expect(error).toContain("The template `text`");
        expect(error).toContain("sources.jenkins.settings.thread");
    });

    it("refuses a body that has the thread and not one field of the text, and stores one that has some of them", async () => {
        const headers = { "x-haumea-token": "s3cret" };
        const admitted: Array<Trigger> = [];

        // The text template is fixed text around its fields: with none of them it says nothing.
        const some = await post(
            headers,
            JSON.stringify({ job: { name: "api-build" } }),
            admitted
        );

        expect(some.status).toBe(202);
        expect(admitted[0]?.text).toBe("api-build #: ");

        const none = await post(
            headers,
            JSON.stringify({ job: { name: "api-build" } }),
            [],
            { text: "{build.status}" }
        );

        expect(none.status).toBe(422);
        expect(JSON.parse(none.body).error).toContain("The template `text`");
        expect(JSON.parse(none.body).error).not.toContain(
            "The template `thread`"
        );
    });

    it("answers 400 to a body that is not JSON, and stores nothing", async () => {
        expect(
            await post({ "x-haumea-token": "s3cret" }, "status=FAILURE")
        ).toEqual({
            status: 400,
            admitted: [],
            body: '{"error":"The body is not JSON."}',
        });
    });

    it("tells a sender without the secret one general sentence, the same for a missing and a wrong secret", async () => {
        const body = JSON.stringify(event);
        const told = '{"error":"The request did not carry the right secret."}';

        expect((await post({}, body)).body).toBe(told);
        expect((await post({ "x-haumea-token": "s3cre" }, body)).body).toBe(
            told
        );
        expect(told).not.toContain("s3cret");
    });

    // The status table of docs/009 section 3.1 is the contract of the bundled kind.
    it("answers 400 to an empty body and to a JSON body sent as a form, as before", async () => {
        const headers = { "x-haumea-token": "s3cret" };

        expect(await post(headers, "")).toMatchObject({
            status: 400,
            admitted: [],
        });
        expect(
            await post(
                { ...headers, "content-type": "text/plain" },
                "status=FAILURE"
            )
        ).toMatchObject({ status: 400, admitted: [] });
        // The bundled kind reads the body as JSON whatever the content type says.
        expect(
            await post(
                { ...headers, "content-type": "text/plain" },
                JSON.stringify(event)
            )
        ).toMatchObject({ status: 202 });
    });

    it("does not read a body over the limit, even with the secret", async () => {
        const huge = JSON.stringify({ job: "x".repeat(MAX_BODY_BYTES + 10) });

        const result = await post({ "x-haumea-token": "s3cret" }, huge);

        // Its own status and sentence: a person who set the sender up does not look for a JSON fault.
        expect(result.status).toBe(413);
        expect(JSON.parse(result.body)).toEqual({
            error: "The body is larger than 5 MB.",
        });
        expect(result.admitted).toEqual([]);

        // A body that is not JSON keeps 400 and its sentence.
        expect(
            await post({ "x-haumea-token": "s3cret" }, "{not json")
        ).toMatchObject({
            status: 400,
            body: '{"error":"The body is not JSON."}',
        });
    });
});
