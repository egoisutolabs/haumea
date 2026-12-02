// Owns checks of independent panel requests and five-second deadlines.
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import type { PluginPanel } from "../../src/plugins/panel.ts";
import { serve } from "../support/admin-plugins.ts";

const path = "/api/plugin-panel?plugin=0&panel=0";

const panel = (render: PluginPanel["render"]): PluginPanel => ({
    id: "queue",
    title: "Queue",
    render,
});

const plugin = (...panels: PluginPanel[]) =>
    loadedPlugin("queue", API.plugin({ panels }));

it.each(["Effect"])(
    "ends a never-settling %s after five seconds while other panels answer",
    async () => {
        vi.useFakeTimers();

        const server = serve(
            plugin(
                panel(() => Effect.never),
                {
                    id: "fast",
                    title: "Fast",
                    render: () =>
                        Effect.succeed([{ kind: "text", text: "Ready" }]),
                }
            )
        );

        let finished = false;

        const pending = server.call(undefined, "GET", path).then((response) => {
            finished = true;

            return response;
        });

        await vi.advanceTimersByTimeAsync(1);

        const answering = server.call(
            undefined,
            "GET",
            "/api/plugin-panel?plugin=0&panel=1"
        );

        // A render is a fiber of its own: it needs a turn of the scheduler, which the fake timers hold.
        await vi.advanceTimersByTimeAsync(1);

        const fast = await answering;

        expect(JSON.parse(fast.text)).toEqual({
            blocks: [{ kind: "text", text: "Ready" }],
        });
        expect(JSON.parse((await server.call()).text)[0].panels).toHaveLength(
            2
        );
        await vi.advanceTimersByTimeAsync(4997);
        expect(finished).toBe(false);

        // The deadline, then the turns of the scheduler in which the run's scope closes and the route answers.
        for (let turn = 0; turn < 50 && !finished; turn++)
            await vi.advanceTimersByTimeAsync(1);
        expect(JSON.parse((await pending).text)).toEqual({
            error: "Panel failed.",
        });
        expect(server.logs.join(" ")).toContain(
            "Deadline passed after 5 seconds"
        );
    }
);
