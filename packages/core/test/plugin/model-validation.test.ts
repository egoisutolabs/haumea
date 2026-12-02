// Tests invalid plugin model declarations without exposing their credentials.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { unconfiguredFiles } from "../../src/plugins/trust/runtime.ts";
import { loadPlugins } from "../../src/plugins/load.ts";

const failure = async (models: string) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-models-"));
    const file = join(directory, "plugins", "endpoint.mjs");
    mkdirSync(join(directory, "plugins"));
    writeFileSync(file, `export default h => h.plugin({ models: ${models} });`);

    try {
        return (
            await Effect.runPromise(
                loadPlugins({ files: unconfiguredFiles([file]) }).pipe(
                    Effect.flip
                )
            )
        ).message;
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
};

describe("plugin model declarations", () => {
    it("rejects missing fields, invalid URLs and unknown fields before serving", async () => {
        expect(
            await failure(
                '[{ name: "private", url: "https://private.example/v1" }]'
            )
        ).toContain("`models[0].model` is missing");
        expect(
            await failure(
                '[{ name: "private", url: "file:///private", model: "m" }]'
            )
        ).toContain("`models[0].url` is not valid");
        expect(
            await failure(
                '[{ name: "private", url: "https://private.example/v1", model: "m", typo: true }]'
            )
        ).toContain("`models[0].typo` is not a field");
    });
    it("redacts keys and headers even when another model field is invalid", async () => {
        const message = await failure(
            '[{ name: "private", url: "key4", apiKey: "key4", headers: { "x-token": "hidden-header" }, model: "m" }]'
        );

        expect(message).toContain("did not load");
        expect(message).not.toMatch(/key4|hidden-header/);
    });
});
