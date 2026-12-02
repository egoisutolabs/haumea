// @ts-check
// A tool whose arguments are a plain JSON Schema object, such as one copied from another tool definition. The
// host checks each call against it; `run` gets the arguments as the JSON they are.
import { Effect } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function jsonSchemaTool(haumea) {
    return haumea.plugin({
        name: "json-schema-tool",
        tools: [
            haumea.tool({
                name: "service_scale",
                description: "Set how many replicas of a service run.",
                parameters: {
                    type: "object",
                    properties: {
                        service: {
                            type: "string",
                            description: "The service name, such as checkout.",
                        },
                        replicas: { type: "integer", minimum: 1, maximum: 20 },
                        environment: { enum: ["staging", "production"] },
                    },
                    required: ["service", "replicas"],
                    additionalProperties: false,
                },
                run: (args) =>
                    Effect.succeed(
                        `Scaled ${String(args["service"])} to ${String(args["replicas"])} in ${String(args["environment"] ?? "staging")}.`
                    ),
            }),
        ],
    });
}
