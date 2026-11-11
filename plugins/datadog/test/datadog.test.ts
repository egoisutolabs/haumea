// Tests of the Datadog Source: an alert of a monitor becomes an event on the monitor's Thread, with its signal.
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { describe, expect, it } from "vitest";
import type { Trigger } from "@haumea/core/plugin";
import { collectingInbox } from "@haumea/core/plugin";
import { DatadogKind, transitionSignal } from "../src/index.ts";

const alert = (transition: string) => ({
    id: "e-77",
    monitor: "4411",
    title: "checkout p95 latency",
    transition,
    body: "p95 is 2.4 s",
    url: "https://app.datadoghq.com/monitors/4411",
});

/** Post an alert to the route of a Datadog instance, and answer the status and what was admitted. */
const post = async (
    token: string,
    body: ReturnType<typeof alert>,
    settings: Record<string, string> = {}
) => {
    const admitted: Array<Trigger> = [];

    const loaded = await Effect.runPromise(
        DatadogKind.load("alerts", { secret: "s3cret", ...settings })
    );

    const { handler, dispose } = HttpRouter.toWebHandler(
        Option.getOrThrow(Option.fromNullishOr(loaded.routes)).pipe(
            Layer.provide(
                Layer.mergeAll(collectingInbox(admitted), FetchHttpClient.layer)
            )
        ),
        { disableLogger: true }
    );

    const response = await handler(
        new Request(`http://haumea${settings["path"] ?? "/sources/alerts"}`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-haumea-token": token,
            },
            body: JSON.stringify(body),
        })
    );

    await dispose();

    return { status: response.status, admitted, loaded };
};

describe("the Datadog Source", () => {
    it("reads an alert as a senderless event on its monitor's Thread, failing or recovered", async () => {
        const failing = await post("s3cret", alert("Triggered"));

        expect(failing.status).toBe(202);
        expect(failing.admitted[0]).toMatchObject({
            id: "alerts:e-77",
            threads: ["alerts:monitor:4411"],
            actor: { id: "", human: false },
            scope: { row: "monitors", observed: true },
            signal: "failing",
            channels: [],
            meta: { monitor: "4411" },
        });

        const recovered = await post("s3cret", alert("Recovered"));

        expect(recovered.admitted[0]?.signal).toBe("recovered");

        // A transition that is neither is an event without a signal.
        const other = await post("s3cret", alert("No Data"));

        expect(other.admitted[0]).not.toHaveProperty("signal");
        expect(transitionSignal(" Re-Triggered ")).toBe("failing");
    });

    it("takes no alert without the secret, and listens on the path the settings give", async () => {
        expect((await post("wrong", alert("Triggered"))).admitted).toEqual([]);

        const moved = await post("s3cret", alert("Triggered"), {
            path: "/hooks/datadog",
        });

        expect(moved.status).toBe(202);
        // The Source listens to its monitors only.
        expect(moved.loaded.scope("monitors").listened).toBe(true);
        expect(moved.loaded.scope("ops").listened).toBe(false);
    });
});
