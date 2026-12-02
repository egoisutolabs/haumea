// Check settings validation, local references and environment references in editor schemas.
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { configJsonSchema } from "../src/app/config/json-schema.ts";
import { defineSource, type SourceKind } from "../src/sources/kind.ts";
import { simpleSource } from "../src/plugins/simple-source.ts";
import { editorValidator } from "./support/editor-schema.ts";

const settings = Schema.Struct({
    mode: Schema.Literals(["fast", "slow"]),
    count: Schema.Number,
    nested: Schema.Struct({
        name: Schema.String.check(Schema.isMinLength(12)),
    }),
    names: Schema.Array(Schema.Literal("allowed")),
    labels: Schema.Record(Schema.String, Schema.Literal("label")),
}).annotate({ identifier: "Settings" });

const first = simpleSource({ kind: "first", description: "First", settings });

const second = defineSource({
    kind: "second",
    description: "Second",
    settings: Schema.Struct({ other: Schema.Boolean }).annotate({
        identifier: "Settings",
    }),
    make: () => ({
        notes: "",
        scope: () => ({ listened: true, observed: false }),
    }),
});

const manual: SourceKind = {
    kind: "manual",
    description: "No schema",
    load: first.load,
};

const accepts = editorValidator(configJsonSchema([first, second, manual]));

const valid = {
    mode: "fast",
    count: 1,
    nested: { name: "hello world!" },
    names: ["allowed"],
    labels: { a: "label" },
};

const config = (settings: Schema.Json, kind = "first") => ({
    models: { url: "url", apiKey: "key", worker: "w", assessor: "a" },
    sources: { source: { kind, settings } },
    policy: { mode: "observe", rules: [], sources: {}, tools: [] },
});

describe("Source settings in editors", () => {
    it("keeps each kind's definitions separate, including the root reference", () => {
        expect(first.settingsSchema).toHaveProperty("$defs.Settings");
        expect(accepts(config(valid))).toBe(true);
        expect(accepts(config({ other: true }, "second"))).toBe(true);
        expect(accepts(config(valid, "second"))).toBe(false);
    });

    it("refuses misspelled and missing settings keys", () => {
        expect(accepts(config({ ...valid, typo: 1 }))).toBe(false);
        expect(accepts(config({ ...valid, nested: { naem: "hello" } }))).toBe(
            false
        );
        expect(accepts(config({}))).toBe(false);
    });

    it("allows environment references in constrained, nested, list and map strings", () => {
        for (const reference of ["env:VALUE", "env?:VALUE"]) {
            expect(
                accepts(
                    config({
                        ...valid,
                        mode: reference,
                        nested: { name: reference },
                        names: [reference],
                        labels: { a: reference },
                    })
                )
            ).toBe(true);
        }

        expect(accepts(config({ ...valid, mode: "bad" }))).toBe(false);
        expect(accepts(config({ ...valid, nested: { name: "bad" } }))).toBe(
            false
        );
    });

    it("does not allow environment references in number or object settings", () => {
        for (const reference of ["env:VALUE", "env?:VALUE"]) {
            expect(accepts(config({ ...valid, count: reference }))).toBe(false);
            expect(accepts(config({ ...valid, nested: reference }))).toBe(
                false
            );
            expect(accepts(config(reference))).toBe(false);
        }
    });

    it("allows references for a string enum that names non-finite numbers", () => {
        const strings = simpleSource({
            kind: "strings",
            description: "String literals",
            settings: Schema.Struct({
                word: Schema.Literals(["Infinity", "-Infinity", "NaN"]),
            }),
        });

        const acceptsStrings = editorValidator(configJsonSchema([strings]));
        expect(acceptsStrings(config({ word: "env:WORD" }, "strings"))).toBe(
            true
        );
    });

    it("keeps unknown kinds and kinds made without schemas open", () => {
        for (const kind of ["uninstalled", "manual"])
            expect(accepts(config({ anything: [1, true, {}] }, kind))).toBe(
                true
            );
    });
});
