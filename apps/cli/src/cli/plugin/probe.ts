// Isolate diagnostic loads so an update checks the new package and all of its new imports.
import { resolve } from "node:path";
import { disabledPlugins, isPluginPath } from "@haumea/core/plugins/files.ts";
import { checkOrigins, pluginSettings } from "./load.ts";
import { Worker } from "node:worker_threads";
import { Schema } from "effect";
import { paths, Problem, type Context } from "../context.ts";

const Reply = Schema.Struct({ ok: Schema.Boolean, text: Schema.String });

/** Load one plugin or the enabled set in a fresh worker and return its parts, or explain its failure. */
export const probePlugin = async (
    context: Context,
    origin: string | undefined,
    reserved: ReadonlySet<string>,
    directory = paths(context).directory,
    /** False for `haumea plugin check --no-layers`: no plugin's Layer is built. */
    layers = true
): Promise<string> => {
    const source = import.meta.url.endsWith(".ts");
    const { config, directory: home } = paths(context);

    const stopped = new Set(
        disabledPlugins(config).map((entry) =>
            isPluginPath(entry.origin)
                ? resolve(home, entry.origin)
                : entry.origin
        )
    );

    const origins =
        origin === undefined
            ? checkOrigins(context).filter((entry) => !stopped.has(entry))
            : [origin];

    const worker = new Worker(
        new URL(`./probe-worker.${source ? "ts" : "js"}`, import.meta.url),
        {
            workerData: {
                config,
                directory,
                origins,
                together: origin === undefined,
                layers,
                reserved: [...reserved],
                ...pluginSettings(context),
            },
            execArgv: [],
        }
    );

    try {
        return await new Promise<string>((resolve, reject) => {
            worker.once("message", (message: typeof Reply.Type) => {
                try {
                    const reply = Schema.decodeUnknownSync(Reply)(message);

                    if (reply.ok) resolve(reply.text);
                    else reject(new Problem(reply.text));
                } catch (error) {
                    reject(error);
                }
            });
            worker.once("error", reject);
            worker.once("exit", (code) =>
                reject(
                    new Problem(
                        `Plugin check exited with ${code} without a result.`
                    )
                )
            );
        });
    } finally {
        await worker.terminate();
    }
};
