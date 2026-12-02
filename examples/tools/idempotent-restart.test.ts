// The Effect restart tool: the typed error of an unclear outcome, and the same recovery across a cut process as
// the plain tool has.
import { it } from "@effect/vitest";
import {
    callTool,
    fakeHttp,
    loadPlugin,
    run,
    runTicket,
    runTool,
    type TicketTurn,
} from "@haumea/core/testing";
import { Effect } from "effect";
import { afterEach, expect, vi } from "vitest";

const file = new URL("./idempotent-restart.ts", import.meta.url);

const policy = { tools: [{ tool: "service_restart", tier: "auto" }] } as const;

const restart = (id: string): TicketTurn => ({
    calls: [{ id, tool: "service_restart", args: { service: "checkout" } }],
});

const blocked: TicketTurn = {
    report: { state: "blocked", text: "A person must check checkout." },
};

afterEach(() => vi.unstubAllGlobals());

it.effect(
    "sends the call id as the idempotency key, through the host's HTTP client",
    () =>
        Effect.gen(function* () {
            const http = fakeHttp(() => new Response(null, { status: 201 }));
            const plugin = yield* loadPlugin(file);

            const output = yield* callTool(
                plugin,
                "service_restart",
                { service: "checkout" },
                "restart-1"
            ).pipe(Effect.provide(http.layer));

            expect(output).toMatchObject({
                isError: false,
                text: "checkout restarted",
            });
            expect(http.requests).toEqual([
                "POST https://ops.example/restarts",
            ]);
            expect(http.seen[0]?.headers["idempotency-key"]).toBe("restart-1");
        })
);

it.effect(
    "fails with its typed error when the answer is unclear: a write's failure is an unknown outcome",
    () =>
        Effect.gen(function* () {
            const http = fakeHttp(() => new Response(null, { status: 502 }));
            const plugin = yield* loadPlugin(file);
            const args = { service: "checkout" };

            const failure = yield* runTool(
                plugin,
                "service_restart",
                args
            ).pipe(Effect.flip, Effect.provide(http.layer));

            expect(failure._tag).toBe("RestartUnclear");

            expect(
                yield* callTool(plugin, "service_restart", args).pipe(
                    Effect.provide(http.layer)
                )
            ).toMatchObject({
                isError: true,
                unknownOutcome: true,
                text: "The restart's outcome is unclear. The outcome of service_restart is unknown: it may have taken effect. Check its effect before you call it again.",
                data: { error: { tag: "RestartUnclear" } },
            });
        })
);

it("finds the receipt of a restart that was cut before its outcome was stored, and does not restart again", async () => {
    const receipts = new Set<string>();
    const log: Array<string> = [];

    vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async (url, options) => {
            if (options?.method === "POST") {
                const key = new Headers(options.headers).get("idempotency-key");

                log.push(`restart ${key}`);
                receipts.add(key ?? "");

                return new Response(null, { status: 201 });
            }

            const key = decodeURIComponent(String(url).split("/").at(-1) ?? "");

            log.push(`lookup ${key}`);

            return new Response(null, {
                status: receipts.has(key) ? 200 : 404,
            });
        })
    );

    const first = await run(
        runTicket({
            plugin: file,
            policy,
            turns: [restart("restart-1")],
            stopAt: { callId: "restart-1", at: "outcome" },
        })
    );

    const recovered = await run(first.restart({ turns: [blocked] }));

    expect(log).toEqual(["restart restart-1", "lookup restart-1"]);
    expect(recovered.journal.outcomes).toMatchObject([
        { id: "restart-1", output: { isError: false, reconciled: "done" } },
    ]);
});
