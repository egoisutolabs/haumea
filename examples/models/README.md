<!-- Owns the model example's config, execution and test instructions. -->

# Select a plugin model

[private-model.mjs](private-model.mjs) uses `haumea.configure` to turn a resolved key into
the named endpoint `private`. [haumea.json](haumea.json) selects `plugin:private` for the worker and
keeps the assessor on the main endpoint. `assessment.model` can override the assessor selector.
The example URLs are placeholders and `main-test-key` is a fake key.

From the checkout root, run the tests without a model or network connection:

```sh
pnpm --dir examples exec vitest run models/private-model.test.ts
```

The [tests](private-model.test.ts) load the plugin with `@haumea/core/testing` and resolved
settings. [model-host.ts](model-host.ts) decodes the actual config, supplies `MODEL_KEY=key+1234`,
and connects the host's model selection to a recording HTTP client. This host integration test imports
runtime modules because the public testing kit does not run configured model endpoints.
The plugin itself uses only the supplied public API.

The tests check both role URLs and model ids, HTTP credentials, the assessor override, a missing endpoint
name, and redaction of the endpoint's own key in its response text, with the tool arguments left as the model gave them (the answer of
the other endpoint, which never got that key, is left as the model gave it). The four-character minimum for registered
secrets still applies; the synthetic key has eight characters. The response test includes a Unicode escape
inside the JSON arguments, so removing only the outer response text is not enough.

To use the example with a real service:

1. Copy `private-model.mjs` into `plugins/` next to your config.
2. Edit its `url` and `model` to match your OpenAI-compatible service.
3. Add `"pluginSettings": { "inference": { "key": "env:MODEL_KEY" } }` to the config.
4. Run `haumea secret set MODEL_KEY`.
5. Set `models.worker` to `"plugin:private"`; keep valid main `models.url`, `models.apiKey` and assessor settings.
6. Run `haumea doctor`, then `haumea ask`.

No tool permission comes from an endpoint. Add Policy rules for the tools your worker needs.
See [the model contract](../../docs/014-plugin-reference.md#8-models).
