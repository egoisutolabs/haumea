// Check the Schema table of the plugin reference, and the guide's short cheat sheet, against the installed Effect: both forms of each row are evaluated as they
// are written, built into a tool each, shown to the model as the row says, and decode a sample. The short form
// of a row must give the Schema of its long form.
import { readFileSync } from "node:fs";
import { callTool, loadPlugin, run } from "@haumea/core/testing";
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";

const read = (name: string): string =>
    readFileSync(new URL(`../../docs/${name}`, import.meta.url), "utf8");

// The whole table is the reference's (014, section 2.1); the guide (012) shows its short form only.
const sheet =
    read("014-plugin-reference.md")
        .split("### 2.1 Tool arguments")[1]
        ?.split(/^#{2,4} /m)[0] ?? "";

const guideSheet =
    read("012-plugins.md")
        .split("#### Schema cheat sheet")[1]
        ?.split(/^#{2,4} /m)[0] ?? "";

/**
 * One row of the table: what to take, the short form, the long form, the JSON Schema the model sees, and whether
 * it is required.
 */
const rows = [
    ...sheet.matchAll(
        /^\| ([^|`]+?) +\| `([^`]+)` +\| `([^`]+)` +\| `([^`]+)` +\| (yes|no) +\|$/gm
    ),
].map(
    ([
        ,
        label = "",
        short = "",
        expression = "",
        seen = "",
        required = "",
    ]) => ({
        label,
        short,
        expression,
        seen,
        required: required === "yes",
    })
);

/** A value each row takes, and one it refuses. */
const SAMPLES = new Map<string, readonly [good: Schema.Json, bad: Schema.Json]>(
    Object.entries({
        "A text": ["payments", 7],
        "A number": [1.5, "1.5"],
        "A whole number": [3, 1.5],
        "Yes or no": [true, "yes"],
        "A key that may be left out": [true, "yes"],
        "One of a few words": ["staging", "dev"],
        "A list": [["a", "b"], "a"],
        "An object inside": [{ from: "22:00", to: "04:00" }, { from: "22:00" }],
        "A map with free keys": [{ team: "payments" }, { team: 1 }],
        "A number with a minimum": [1, 0],
        "A whole number in a range": [50, 51],
        "A text with a longest length": ["short", "x".repeat(201)],
        "A default value": [5, "5"],
        "A value or null": [null, 1],
        "A description for the model": ["payments", 7],
    })
);

const key = (index: number) => `k${index}`;

type Form = "short" | "long";

const load = (form: Form = "long") =>
    run(
        loadPlugin((haumea) => {
            // Each expression runs exactly as the guide writes it, with `haumea` in scope.
            const fields = Object.fromEntries(
                rows.map((row, index) => [
                    key(index),
                    // SAFETY: the text is this repository's own guide, and the test exists to run it as code.
                    new Function(
                        "haumea",
                        `return ${form === "short" ? row.short : row.expression};`
                    )(haumea) as Schema.Codec<Schema.Json, Schema.Json>,
                ])
            );

            return haumea.plugin({
                name: "sheet",
                tools: [
                    haumea.tool({
                        name: "sheet",
                        description: "Take one argument of each row.",
                        parameters:
                            form === "short"
                                ? haumea.args(fields)
                                : haumea.Schema.Struct(fields),
                        run: (args) => Effect.sync(() => JSON.stringify(args)),
                    }),
                ],
            });
        })
    );

const good = (): Record<string, Schema.Json> =>
    Object.fromEntries(
        rows.flatMap((row, index) => {
            const sample = SAMPLES.get(row.label);

            return sample === undefined ? [] : [[key(index), sample[0]]];
        })
    );

it("has a row for each form an author needs, and a sample for each row", () => {
    expect(rows.length).toBeGreaterThanOrEqual(12);
    expect(rows.map((row) => row.label).sort()).toEqual(
        [...SAMPLES.keys()].sort()
    );

    for (const row of rows)
        expect(row.expression, row.label).toMatch(/^haumea\.Schema\./);
});

it("shows in the guide's cheat sheet the short form of every row of the reference's table, as it is there", () => {
    const shown = [
        ...guideSheet.matchAll(
            /^\| ([^|`]+?) +\| `([^`]+)` +\| (yes|no) +\|$/gm
        ),
    ].map(([, label = "", short = "", required = ""]) => ({
        label,
        short,
        required: required === "yes",
    }));

    expect(shown).toEqual(
        rows.map(({ label, short, required }) => ({ label, short, required }))
    );
});

it("gives the same Schema for the short form of each row as for its long form", async () => {
    const short = (await load("short")).tools[0]?.parameters;
    const long = (await load("long")).tools[0]?.parameters;

    // The range row writes two checks where the long form writes one: the model sees the same bounds.
    expect(short).toEqual(long);
});

it("shows the model the JSON Schema that each row says", async () => {
    const tool = (await load()).tools[0];

    const parameters = Schema.decodeUnknownSync(
        Schema.Struct({
            properties: Schema.Record(Schema.String, Schema.Json),
            required: Schema.Array(Schema.String),
        })
    )(tool?.parameters);

    for (const [index, row] of rows.entries()) {
        expect(parameters.properties[key(index)], row.label).toMatchObject(
            JSON.parse(row.seen)
        );
        expect(parameters.required.includes(key(index)), row.label).toBe(
            row.required
        );
    }
});

it.each(["short", "long"] as const)(
    "decodes a sample of every row in the %s form, and gives `run` the default of a key that was left out",
    async (form) => {
        const plugin = await load(form);
        const sample = good();
        const all = await run(callTool(plugin, "sheet", sample));

        expect(all.isError, all.text).toBe(false);
        expect(JSON.parse(all.text)).toEqual(sample);

        const optional = rows.flatMap((row, index) =>
            row.required ? [] : [key(index)]
        );

        const less = Object.fromEntries(
            Object.entries(sample).filter(([name]) => !optional.includes(name))
        );

        const answered = await run(callTool(plugin, "sheet", less));

        const defaulted = key(
            rows.findIndex((row) => row.label === "A default value")
        );

        expect(answered.isError, answered.text).toBe(false);
        expect(JSON.parse(answered.text)).toEqual({ ...less, [defaulted]: 20 });
    }
);

it("refuses a wrong value of each row before `run`, and names the argument", async () => {
    const plugin = await load();

    for (const [index, row] of rows.entries()) {
        const bad = SAMPLES.get(row.label)?.[1];

        if (bad === undefined) continue;

        const refused = await run(
            callTool(plugin, "sheet", {
                ...good(),
                [key(index)]: bad,
            })
        );

        expect(refused.isError, row.label).toBe(true);
        expect(refused.text, row.label).toContain(
            "The arguments of sheet are not valid: SchemaError("
        );
        expect(refused.text, row.label).toContain(`at ["${key(index)}"]`);
    }
});
