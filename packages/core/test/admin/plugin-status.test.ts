// Owns checks of status limits, deadlines and redacted diagnostics.
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { plugin, serve } from "../support/admin-plugins.ts";
import { configured, secret } from "../support/plugin/redact.ts";

it.each(["Effect"])(
    "reads %s status and cuts the combined parts to 12 rows of 200 characters",
    async () => {
        const rows = Array.from({ length: 10 }, () => ({
            label: "x".repeat(210),
            value: "y".repeat(210),
        }));

        rows[0] = { label: "Queue depth", value: "3".repeat(210) };

        const status = () => Effect.succeed(rows);

        const loaded = loadedPlugin("queue", [
            API.plugin({ status }),
            API.plugin({ status }),
        ]);

        const answer = JSON.parse((await serve(loaded).call()).text);
        expect(answer[0].status).toHaveLength(12);
        expect(answer[0].status[0]).toEqual({
            label: "Queue depth",
            value: "3".repeat(189),
        });
        expect(answer[0].status[1]).toEqual({
            label: "x".repeat(200),
            value: "",
        });
    }
);

it.each(["throw", "fail", "die", "invalid"])(
    "shows one failed row for %s and redacts the logged cause",
    async (kind) => {
        const plugins = await configured((h) =>
            h.plugin({
                status: () => {
                    if (kind === "fail")
                        return Effect.fail(new Error(`unavailable ${secret}`));

                    if (kind === "die")
                        return Effect.die(new Error(`unavailable ${secret}`));

                    if (kind === "invalid") {
                        // SAFETY: this malformed return models a plugin written in JavaScript.
                        return Effect.succeed([
                            { label: secret, value: 3 },
                        ]) as never;
                    }

                    throw new Error(`unavailable ${secret}`);
                },
            })
        );

        const server = serve(
            ...plugins,
            plugin(() => Effect.succeed([{ label: "Queue depth", value: "3" }]))
        );

        const answer = await server.call();
        expect(answer.status).toBe(200);
        expect(
            JSON.parse(answer.text).map(
                (row: { status: object[] }) => row.status
            )
        ).toEqual([
            [{ label: "Status", value: "Failed" }],
            [{ label: "Queue depth", value: "3" }],
        ]);
        expect(answer.text).not.toContain(secret);
        expect(server.logs.join(" ")).not.toContain(secret);

        if (kind !== "invalid")
            expect(server.logs.join(" ")).toContain(
                "[redacted:env:PRIVATE_ENDPOINT]"
            );
    }
);

it("ends an unanswered status after five seconds", async () => {
    vi.useFakeTimers();
    const server = serve(plugin(() => Effect.never));
    let finished = false;

    const answer = server.call().then((response) => {
        finished = true;

        return response;
    });

    await vi.advanceTimersByTimeAsync(4999);
    expect(finished).toBe(false);
    // The deadline, then the turns in which the run's scope closes.
    await vi.advanceTimersByTimeAsync(10);
    expect(JSON.parse((await answer).text)[0].status).toEqual([
        { label: "Status", value: "Failed" },
    ]);
    expect(server.logs.join(" ")).toContain("Deadline passed after 5 seconds");
});
