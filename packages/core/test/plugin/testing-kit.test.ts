// The runners and stand-ins of the testing kit: `run` for a test written with `await`, the spans it prints with
// `trace`, `passingTime` on the test's clock, and `fakeHttp` in place of the host's HTTP client.
import { Effect, Schedule } from "effect";
import { HttpClient } from "effect/http";
import { expect, it, vi } from "vitest";
import type { Api } from "../../src/plugin.ts";
import {
    callTool,
    fakeHttp,
    loadPlugin,
    passingTime,
    run,
} from "../../src/testing.ts";

const plugin = (haumea: Api) =>
    haumea.plugin({
        name: "kit",
        tools: [
            haumea.tool({
                name: "kit_fetch",
                description: "Read a page, and try again when it fails.",
                parameters: haumea.args({}),
                readOnly: true,
                run: () =>
                    Effect.gen(function* () {
                        const http = yield* HttpClient.HttpClient;

                        yield* Effect.log("fetching the page");

                        const response = yield* http
                            .get("https://kit.example/page")
                            .pipe(Effect.withSpan("kit.request"));

                        return response.status < 400
                            ? yield* response.text
                            : yield* Effect.fail({
                                  _tag: "PageDown" as const,
                                  message: "The page is down.",
                              });
                    }).pipe(
                        Effect.retry({
                            schedule: Schedule.spaced("10 seconds"),
                            times: 2,
                        })
                    ),
            }),
        ],
    });

it("answers a helper's result as a promise, with the test's Layer provided to the plugin", async () => {
    const http = fakeHttp(() => new Response("the page"));

    const output = await run(
        Effect.flatMap(loadPlugin(plugin), (loaded) =>
            callTool(loaded, "kit_fetch", {})
        ),
        { layer: http.layer }
    );

    expect(output).toMatchObject({ text: "the page", isError: false });
    expect(http.requests).toEqual(["GET https://kit.example/page"]);
    expect(http.seen).toHaveLength(1);
});

it("rejects with the Effect's own error, and with a sentence for a failure that is no error", async () => {
    await expect(run(Effect.fail(new Error("the cause")))).rejects.toThrow(
        "the cause"
    );
    await expect(
        run(Effect.fail({ _tag: "PageDown", message: "down" }))
    ).rejects.toThrow(
        'The test\'s Effect failed with PageDown: {"_tag":"PageDown","message":"down"}. A failure that the test expects is read with Effect.flip or Effect.exit.'
    );
    await expect(run(Effect.interrupt)).rejects.toThrow(
        "The test's Effect was interrupted."
    );
});

it("moves the test's clock until a forked call ends, so two retries of ten seconds take no time on the wall", async () => {
    let tries = 0;

    const http = fakeHttp(() => {
        tries += 1;

        return new Response("page", { status: tries < 3 ? 503 : 200 });
    });

    const started = Date.now();

    const output = await run(
        Effect.gen(function* () {
            const loaded = yield* loadPlugin(plugin);

            const call = yield* Effect.forkChild(
                callTool(loaded, "kit_fetch", {})
            );

            return yield* passingTime(call, "5 seconds");
        }),
        { layer: http.layer, clock: "test" }
    );

    expect(output.text).toBe("page");
    expect(tries).toBe(3);
    expect(Date.now() - started).toBeLessThan(5000);
});

it("prints one line for each part that ran, with the part's own spans under it, when a run is traced", async () => {
    const printed: Array<string> = [];

    const log = vi.spyOn(console, "log").mockImplementation((line: string) => {
        printed.push(String(line));
    });

    try {
        await run(
            Effect.flatMap(loadPlugin(plugin), (loaded) =>
                callTool(loaded, "kit_fetch", {})
            ),
            { layer: fakeHttp(() => new Response("ok")).layer, trace: true }
        );
    } finally {
        log.mockRestore();
    }

    const spans = printed.filter((line) => line.includes("span "));

    const part = spans.findIndex((line) =>
        /^ {2}span plugin\.kit\.tool\.kit_fetch \(\d+\.\d ms, ok\)/.test(line)
    );

    expect(part).toBeGreaterThanOrEqual(0);
    expect(spans[part]).toContain("plugin=kit");
    // The span the tool opened itself is under the part's span, one step in.
    expect(
        spans
            .slice(part + 1)
            .some((line) => /^ {2}span {3,}kit\.request \(/.test(line))
    ).toBe(true);
});
