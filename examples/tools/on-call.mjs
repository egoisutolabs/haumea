// Look up the on-call person in a small rota owned by the operator.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function onCall(haumea) {
    // Replace these entries with your team's rota.
    const rota = new Map([
        ["payments", "Alice"],
        ["platform", "Sam"],
    ]);

    return haumea.plugin({
        name: "on-call",
        tools: [
            haumea.tool({
                name: "on_call_lookup",
                description: "Find the person on call for a team.",
                parameters: Schema.Struct({
                    team: Schema.String,
                }),
                // This is a hint. The Policy still decides whether the tool may run.
                readOnly: true,
                run: ({ team }) =>
                    Effect.sync(() => {
                        const person = rota.get(team);

                        return person === undefined
                            ? { text: `No rota for ${team}.`, isError: true }
                            : `${team}: ${person}`;
                    }),
            }),
        ],
    });
}
