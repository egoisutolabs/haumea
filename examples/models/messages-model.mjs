// @ts-check
// A model behind an endpoint that speaks the anthropic-messages wire format, from an address, a key and a model
// name. `haumea.adapters.anthropicMessages` writes the request and reads the answer; the plugin only names it.
/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function messagesModel(haumea) {
    return haumea.configure({
        settings: haumea.Settings()(
            "messages-model",
            haumea.args({
                url: {
                    type: "string",
                    description:
                        "The endpoint's address, without /v1/messages.",
                },
                apiKey: "string",
                model: "string",
                version: {
                    type: "string",
                    description:
                        "The version of the format, as the endpoint's documentation names it: the value of the anthropic-version header.",
                },
                maxTokens: { type: "integer", min: 1, default: 16000 },
            })
        ),
        make: ({ url, apiKey, model, version, maxTokens }) => ({
            // Select it with "models": { "worker": "plugin:messages" } in haumea.json.
            models: [
                haumea.model({
                    name: "messages",
                    generate: haumea.adapters.anthropicMessages({
                        url,
                        apiKey,
                        model,
                        version,
                        maxTokens,
                    }),
                }),
            ],
        }),
    });
}
