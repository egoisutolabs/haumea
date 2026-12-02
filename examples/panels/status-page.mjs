// Show the state of the team's status page in the dashboard: one status row, and a pinned panel with a link.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function statusPage(haumea) {
    return haumea.configure({
        settings: haumea.Settings()(
            "status-page",
            Schema.Struct({ page: Schema.String })
        ),
        // { "page": "https://status.example.com" }: the page people open. Its summary is at /summary.json.
        make: ({ page }) => {
            let read = { at: 0, state: "unknown" };

            const Summary = Schema.decodeUnknownOption(
                Schema.Struct({ state: Schema.String })
            );

            // The dashboard asks every few seconds. Ask the page at most once a minute. `Effect.promise` runs
            // a promise that cannot fail: every failure in it becomes "unknown".
            const state = Effect.promise(async () => {
                if (Date.now() - read.at < 60_000) return read.state;

                const response = await fetch(`${page}/summary.json`).catch(
                    () => undefined
                );

                // Anything that is not `{ "state": "<text>" }` shows as unknown, and never fails the panel.
                const summary = Summary(
                    response?.ok ? await response.json().catch(() => ({})) : {}
                );

                read = {
                    at: Date.now(),
                    state:
                        summary._tag === "Some"
                            ? summary.value.state
                            : "unknown",
                };

                return read.state;
            });

            return {
                // A status row is a label and a value in the plugin's card. The host waits five seconds.
                status: () =>
                    Effect.map(state, (value) => [
                        { label: "Status page", value },
                    ]),
                panels: [
                    {
                        id: "status-page",
                        title: "Status page",
                        // A pinned panel also shows on Overview.
                        pin: true,
                        render: () =>
                            Effect.map(state, (value) => [
                                {
                                    kind: "text",
                                    text: `The page says: ${value}.`,
                                },
                                // A link must be an absolute http or https URL of at most 200 characters.
                                {
                                    kind: "link",
                                    label: "Open the status page",
                                    href: page,
                                },
                            ]),
                    },
                ],
            };
        },
    });
}
