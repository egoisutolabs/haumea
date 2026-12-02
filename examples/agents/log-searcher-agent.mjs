// @ts-check
// Add a helper agent that sees only the log tools, so a long search does not fill the worker's history. Its list
// of tools narrows what it sees and grants nothing: the Policy decides each call, also the helper's one write.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function logSearcher(haumea) {
    return haumea.plugin({
        name: "log-searcher-agent",
        agents: [
            {
                name: "log-searcher",
                description:
                    "Search service logs and answer with the lines that matter.",
                prompt: "Search the logs for what the brief asks. Try narrower queries when a search answers too much. Answer with at most five lines and say which query found them.",
                // The helper gets only these tools of the session. The Policy still decides each call.
                tools: ["logs_*"],
            },
        ],
        tools: [
            haumea.tool({
                name: "logs_search",
                description: "Search the last hour of a service's logs.",
                parameters: Schema.Struct({
                    service: Schema.String,
                    query: Schema.String,
                }),
                readOnly: true,
                timeoutSeconds: 20,
                run: ({ service, query }) =>
                    Effect.gen(function* () {
                        const url = new URL("https://logs.example/search");

                        url.searchParams.set("service", service);
                        url.searchParams.set("q", query);

                        // `Effect.tryPromise` runs a promise API. It hands over a signal that aborts when
                        // the host interrupts the call, at the deadline or at a stop.
                        const answer = yield* Effect.tryPromise({
                            try: async (signal) => {
                                const response = await fetch(url, { signal });

                                return {
                                    ok: response.ok,
                                    status: response.status,
                                    text: await response.text(),
                                };
                            },
                            // A failure the tool declares has a tag. This tool only reads, so it changed
                            // nothing: the agent reads the message as the result of a failed call.
                            catch: () => ({
                                _tag: "LogsUnreachable",
                                message: "The log search could not be reached.",
                            }),
                        });

                        if (!answer.ok)
                            return {
                                text: `The log search failed: ${answer.status}`,
                                isError: true,
                            };

                        // Cut the answer: a helper's history is small on purpose.
                        return answer.text.slice(0, 4000) || "No lines.";
                    }),
            }),
            haumea.tool({
                name: "logs_pin",
                description:
                    "Keep one log line in the incident record after the log's retention ends.",
                parameters: Schema.Struct({ line: Schema.String }),
                // A write that matches `logs_*`: the helper sees it, and it runs only when the Policy's tier
                // and any Approval allow it. To make a helper a reader, name only read tools in its list.
                run: ({ line }) =>
                    Effect.succeed(`Pinned: ${line.slice(0, 200)}`),
            }),
            haumea.tool({
                name: "service_restart",
                description: "Restart a service.",
                parameters: Schema.Struct({ service: Schema.String }),
                // No `logs_` name: the helper never sees this tool, whatever the Policy says.
                run: ({ service }) => Effect.succeed(`${service} restarted`),
            }),
        ],
    });
}
