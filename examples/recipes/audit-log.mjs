// @ts-check
// Append one JSON line to a file for each tool call that ran and each activity notice.
import { open } from "node:fs/promises";
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function auditLog(haumea) {
    return haumea.configure({
        settings: haumea.Settings()(
            "audit-log",
            Schema.Struct({ file: Schema.String })
        ),
        // { "file": "/var/log/haumea/audit.jsonl" }
        make: ({ file }) => {
            /** @type {import("node:fs/promises").FileHandle | undefined} */
            let log;

            // Before `start` and after shutdown there is no file: the line is dropped.
            /** @param {Record<string, string | number | boolean | undefined>} line One record. */
            const write = (line) =>
                Effect.promise(async () => {
                    await log?.appendFile(`${JSON.stringify(line)}\n`);
                });

            return {
                // `start` is an Effect that the host runs once when serving begins, in the plugin's scope.
                // What `acquireRelease` opens, the host closes at shutdown: no stop function to return.
                start: Effect.acquireRelease(
                    Effect.promise(async () => {
                        log = await open(file, "a");

                        return log;
                    }),
                    (opened) =>
                        Effect.promise(async () => {
                            log = undefined;
                            await opened.close();
                        })
                ),
                hooks: haumea.hooks({
                    // Names and ids only. Arguments and results can hold secrets: keep them out of the file.
                    toolResult: ({ ticket, call, tier, result }) =>
                        write({
                            at: Date.now(),
                            kind: "tool",
                            ticketId: ticket.id,
                            callId: call.id,
                            tool: call.tool,
                            tier,
                            isError: result.isError,
                        }),
                    // Notices are best effort. For a complete record, read haumea's own Journal.
                    activity: (entry) =>
                        write({
                            at: entry.at,
                            kind: entry.kind,
                            state: entry.state,
                            ticketId: entry.ticketId,
                            tool: entry.tool,
                            id: entry.id,
                        }),
                }),
            };
        },
    });
}
