// Owns the configured private model endpoint; the host selects it by name.
import { Schema } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function privateModel(haumea) {
    return haumea.configure({
        settings: haumea.Settings()(
            "inference",
            Schema.Struct({ key: Schema.NonEmptyString })
        ),
        make: ({ key }) => ({
            models: [
                {
                    name: "private",
                    url: "https://models.example/v1",
                    apiKey: key,
                    model: "team-model",
                },
            ],
        }),
    });
}
