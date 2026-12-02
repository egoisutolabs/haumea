// Make a second person approve calls of the tools the team names, even when the Policy says auto.
import { Effect, Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function twoPersonRule(haumea) {
    return haumea.configure({
        settings: haumea.Settings()(
            "two-person-rule",
            Schema.Struct({
                tools: Schema.Array(Schema.String),
            })
        ),
        // Tool names, with "*" for any text: { "tools": ["deploy_*", "db_migrate"] }.
        make: ({ tools }) => {
            // Every character is literal, and only "*" matches any text.
            const patterns = tools.map(
                (pattern) =>
                    new RegExp(
                        `^${pattern
                            .split("*")
                            .map((part) =>
                                part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
                            )
                            .join(".*")}$`
                    )
            );

            return {
                hooks: haumea.hooks({
                    // `confirm` can only add a person. It cannot allow a call the Policy denies.
                    toolCall: ({ call }) =>
                        Effect.sync(() =>
                            patterns.some((pattern) => pattern.test(call.tool))
                                ? {
                                      confirm: `${call.tool} needs a second person. Check the change before you approve.`,
                                  }
                                : undefined
                        ),
                }),
            };
        },
    });
}
