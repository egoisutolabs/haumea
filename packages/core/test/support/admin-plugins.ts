// Owns the plugin route test listener and its captured diagnostics.
import { Layer, Logger } from "effect";
import { HttpRouter } from "effect/http";
import { pluginRoutes } from "../../src/admin/plugins.ts";
import type { PluginStatus } from "../../src/plugins/contribution.ts";
import type { LoadedPlugin } from "../../src/plugins/loaded.ts";
import { afterEach, vi } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { loadedPlugin } from "../../src/plugins/loaded.ts";
import { Plugins } from "../../src/plugins/load.ts";

/** Serve the real guarded plugin route without opening a socket. */
const pluginServer = (plugins: ReadonlyArray<LoadedPlugin>) => {
    const logs: string[] = [];

    const { handler, dispose } = HttpRouter.toWebHandler(
        pluginRoutes(3979).pipe(
            Layer.provideMerge(
                Layer.mergeAll(
                    Layer.succeed(Plugins, plugins),
                    Logger.layer([
                        Logger.make(
                            (event) =>
                                void logs.push(JSON.stringify(event.message))
                        ),
                    ])
                )
            )
        ),
        { disableLogger: true }
    );

    const call = async (
        headers: Record<string, string> = { host: "localhost:3979" },
        method = "GET",
        path = "/api/plugins"
    ) => {
        const response = await handler(
            new Request(`http://localhost:3979${path}`, {
                headers,
                method,
            })
        );

        return {
            status: response.status,
            text: await response.text(),
            headers: response.headers,
        };
    };

    return { call, dispose, logs };
};

const servers: ReturnType<typeof pluginServer>[] = [];

/** Open a route listener and dispose it after the test. */
export const serve = (...plugins: Parameters<typeof pluginServer>[0]) => {
    const server = pluginServer(plugins);
    servers.push(server);

    return server;
};

/** Make a loaded plugin with optional status text. */
export const plugin = (status?: PluginStatus) =>
    loadedPlugin(
        "@team/queue",
        API.plugin(
            status === undefined ? { name: "queue" } : { name: "queue", status }
        )
    );

afterEach(async () => {
    for (const server of servers.splice(0)) await server.dispose();
    vi.useRealTimers();
});
