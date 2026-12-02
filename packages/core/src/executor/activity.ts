// The live agent sessions of this process, as the stall watch reads them. The agent runtime tracks each session;
// the Executor port reads them. Its own service, so the Executor port does not need the agent runtime.
import { Context, Effect, Layer } from "effect";
import type { Activity } from "../core/ports.ts";

/** The fields of a session that its Activity shows. They change as the session runs. */
export interface Live {
    readonly assignmentId: string;
    readonly running: boolean;
    readonly lastProgressAt: number;
    readonly tool:
        | { readonly name: string; readonly since: number }
        | undefined;
}

/** The live sessions of this process, by Ticket. It is not durable. */
export class Activities extends Context.Service<
    Activities,
    {
        /** Show the Ticket's session; it replaces an earlier one. */
        readonly track: (ticketId: string, live: Live) => Effect.Effect<void>;
        /** Stop showing the Ticket's session. */
        readonly untrack: (ticketId: string) => Effect.Effect<void>;
        /** The Activity of the Ticket's session now, if this process has one. */
        readonly get: (ticketId: string) => Effect.Effect<Activity | undefined>;
    }
>()("haumea/Activities") {
    static readonly layer = Layer.sync(Activities, () => {
        const sessions = new Map<string, Live>();

        return {
            track: (ticketId, live) =>
                Effect.sync(() => {
                    sessions.set(ticketId, live);
                }),
            untrack: (ticketId) =>
                Effect.sync(() => {
                    sessions.delete(ticketId);
                }),
            get: (ticketId) =>
                Effect.sync((): Activity | undefined => {
                    const live = sessions.get(ticketId);

                    if (live === undefined) return undefined;

                    const base = {
                        assignmentId: live.assignmentId,
                        running: live.running,
                        lastProgressAt: live.lastProgressAt,
                    };

                    return live.tool === undefined
                        ? base
                        : { ...base, tool: live.tool };
                }),
        };
    });
}
