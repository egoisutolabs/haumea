// The registry: the Source instances of the config, their routes and background intakes, and the Channels port.
// The instances and the Channels port are in `registry/`; this file has the other layers and exports them all.
import { Effect, Layer } from "effect";
import { Bindings } from "../core/ports.ts";
import type { LoadedSource, SourceError } from "./kind.ts";
import { Sources } from "./registry/instances.ts";

export { approvalInstruction, SourceChannels } from "./registry/channels.ts";

export {
    loadInstances,
    type RunningSource,
    Sources,
} from "./registry/instances.ts";

/** What the routes of the instances need from the HTTP server and the runtime. */
type RouteServices =
    NonNullable<LoadedSource["routes"]> extends Layer.Layer<
        never,
        SourceError,
        infer R
    >
        ? R
        : never;

/** The Bindings port on the registry: the Source of a Trigger says which Thread a Ticket opened on it owns. */
export const SourceBindings = Layer.effect(
    Bindings,
    Effect.map(Sources, ({ instances }) => ({
        ownThread: (trigger) =>
            instances
                .find(
                    (instance) =>
                        instance.enabled && instance.id === trigger.source
                )
                ?.binds?.(trigger),
    }))
);

/** The HTTP routes of the enabled instances. */
export const SourceRoutes = Layer.unwrap(
    Effect.gen(function* () {
        const { instances } = yield* Sources;

        let routes: Layer.Layer<never, SourceError, RouteServices> =
            Layer.empty;

        for (const instance of instances) {
            if (instance.enabled && instance.routes !== undefined)
                routes = Layer.merge(routes, instance.routes);
        }

        return routes;
    })
);

/** The background intakes of the enabled instances, such as sockets and poll loops, forked for the process's life. */
export const SourceRuns = Layer.effectDiscard(
    Effect.gen(function* () {
        const { instances } = yield* Sources;

        for (const instance of instances) {
            if (instance.enabled && instance.run !== undefined)
                yield* Effect.forkScoped(instance.run);
        }
    })
);
