// `http.host`: the address the Sources' port listens on. No host is every address of the machine, which a container
// needs; a value is an IP address, and anything else is a config mistake in plain words.
import { Effect, type Schema } from "effect";
import { describe, expect, it } from "vitest";
import { decodeConfig } from "../src/app/config.ts";
import { configJsonSchema } from "../src/app/config/json-schema.ts";

const mistake = async (http: Schema.Json) => {
    const result = await Effect.runPromise(
        Effect.result(
            decodeConfig(
                JSON.stringify({
                    http,
                    models: {
                        url: "u",
                        apiKey: "k",
                        worker: "w",
                        assessor: "a",
                    },
                    sources: {},
                    policy: { mode: "off", rules: [], sources: {}, tools: [] },
                }),
                {},
                [],
                "haumea.json"
            )
        )
    );

    return result._tag === "Failure" ? result.failure.message : "accepted";
};

describe("http.host", () => {
    it("takes an IP address of the machine, and no host for every address", async () => {
        for (const http of [
            {},
            { host: "127.0.0.1" },
            { host: "0.0.0.0" },
            { host: "::1" },
        ])
            expect(await mistake(http)).toBe("accepted");
    });

    it("refuses a name and a URL, in plain words with an example", async () => {
        for (const host of ["localhost", "http://127.0.0.1", ""])
            expect(await mistake({ host })).toBe(
                `haumea.json has a mistake: \`http.host\` must be an IP address of this machine, such as 127.0.0.1, or 0.0.0.0 for every address, and it is the text "${host}".`
            );
    });

    it("has its sentence in the editor's schema", () => {
        expect(JSON.stringify(configJsonSchema())).toContain(
            "Omitted, it listens on every address of this machine"
        );
    });
});
