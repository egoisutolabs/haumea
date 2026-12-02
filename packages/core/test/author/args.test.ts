// `haumea.args` is a short way to write arguments: each shorthand gives the JSON Schema and the decoding of its
// long form in Effect Schema, a mistake names the argument and the valid choices, and a plain JSON Schema object
// works as `parameters` within the subset the host checks.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { args, type ArgsOf } from "../../src/plugins/args.ts";
import { callTool, loadPlugin, run } from "../../src/testing.ts";

const S = Schema;

/** Each row: the shorthand of one argument, its long form, a value both take and one both refuse. */
const ROWS: ReadonlyArray<
    readonly [
        label: string,
        short: Parameters<typeof args>[0][string],
        long: Schema.Top,
        good: Schema.Json,
        bad: Schema.Json,
    ]
> = [
    ["a text", "string", S.String, "payments", 7],
    ["a number", "number", S.Finite, 1.5, "1.5"],
    ["a whole number", "integer", S.Int, 3, 1.5],
    ["yes or no", "boolean", S.Boolean, true, "yes"],
    ["optional", "boolean?", S.optionalKey(S.Boolean), true, "yes"],
    [
        "one of a few words",
        ["staging", "production"],
        S.Literals(["staging", "production"]),
        "staging",
        "dev",
    ],
    ["a list", "string[]", S.Array(S.String), ["a"], "a"],
    [
        "an optional list",
        "integer[]?",
        S.optionalKey(S.Array(S.Int)),
        [1],
        [1.5],
    ],
    [
        "an object inside",
        args({ from: "string", to: "string" }),
        S.Struct({ from: S.String, to: S.String }),
        { from: "22:00", to: "04:00" },
        { from: "22:00" },
    ],
    [
        "a list of objects",
        { type: args({ id: "integer" }), list: true },
        S.Array(S.Struct({ id: S.Int })),
        [{ id: 1 }],
        [{ id: "1" }],
    ],
    [
        "a default",
        { type: "number", default: 20 },
        S.Finite.pipe(S.withDecodingDefaultKey(Effect.succeed(20))),
        5,
        "5",
    ],
    [
        "a description",
        { type: "string", description: "The team, such as payments." },
        S.String.annotate({ description: "The team, such as payments." }),
        "payments",
        7,
    ],
    [
        "a number with a minimum",
        { type: "number", min: 1 },
        S.Finite.check(S.isGreaterThanOrEqualTo(1)),
        1,
        0,
    ],
    [
        "a whole number in a range",
        { type: "integer", min: 1, max: 50 },
        S.Int.check(S.isGreaterThanOrEqualTo(1), S.isLessThanOrEqualTo(50)),
        50,
        51,
    ],
    [
        "a text with a longest length",
        { type: "string", max: 5 },
        S.String.check(S.isMaxLength(5)),
        "short",
        "too long",
    ],
    [
        "a list with a size",
        { type: "string[]", min: 1, max: 2 },
        S.Array(S.String).check(S.isMinLength(1), S.isMaxLength(2)),
        ["a"],
        [],
    ],
    [
        "optional by option, with a description",
        { type: ["sev1", "sev2"], optional: true, description: "How bad." },
        S.optionalKey(
            S.Literals(["sev1", "sev2"]).annotate({ description: "How bad." })
        ),
        "sev1",
        "sev9",
    ],
    ["a Schema as it is", S.NullOr(S.String), S.NullOr(S.String), null, 1],
];

const json = (schema: Schema.Top) => Schema.toJsonSchemaDocument(schema);

/** What decoding gives: the value, or the failure as the text a model would read. */
const takes = (schema: Schema.Top, value: Schema.Json) => {
    // SAFETY: every schema of this test decodes without a service.
    const result = Schema.decodeUnknownResult(schema as Schema.Codec<unknown>)(
        value
    );

    return result._tag === "Success"
        ? { _tag: "Success" as const, value: result.success }
        : { _tag: "Failure" as const, why: String(result.failure) };
};

it.each(ROWS)(
    "%s: the shorthand is its long form",
    (_label, short, long, good, bad) => {
        const shorthand = args({ value: short });
        const longForm = S.Struct({ value: long });

        expect(json(shorthand)).toEqual(json(longForm));
        expect(takes(shorthand, { value: good })).toEqual(
            takes(longForm, { value: good })
        );
        expect(takes(shorthand, { value: good })._tag).toBe("Success");
        expect(takes(shorthand, { value: bad })._tag).toBe("Failure");
        // What both give when the argument is left out: a failure, `undefined`, or the default.
        expect(takes(shorthand, {})).toEqual(takes(longForm, {}));
    }
);

it("types the decoded arguments: required, optional and defaulted keys", () => {
    const fields = {
        service: "string",
        count: "number?",
        severity: ["sev1", "sev2"],
        dryRun: { type: "boolean", default: false },
        tags: "string[]",
        window: args({ from: "string" }),
        note: { type: "string", optional: true },
    } as const;

    const value: ArgsOf<typeof fields> = {
        service: "checkout",
        severity: "sev1",
        dryRun: false,
        tags: ["a"],
        window: { from: "22:00" },
    };

    // @ts-expect-error a required argument cannot be left out
    const missing: ArgsOf<typeof fields> = {
        severity: "sev1",
        dryRun: false,
        tags: [],
        window: { from: "" },
    };

    // @ts-expect-error a word outside the list is not a severity
    const wrong: ArgsOf<typeof fields>["severity"] = "sev9";

    const count: number | undefined = value.count;
    const note: string | undefined = value.note;

    expect([missing, wrong, count, note].length).toBe(4);
    expect(takes(args(fields), value)._tag).toBe("Success");
});

it.each([
    [
        { count: "nunber" },
        'the argument `count` has the type "nunber", which does not exist. The types are "string", "number", "integer" and "boolean"',
    ],
    [
        { tags: [] },
        "the argument `tags` lists the words it may be, so it needs at least one",
    ],
    [
        { when: { type: "string", defualt: "now" } },
        "the argument `when` has the option `defualt`, which does not exist. The options are: type, list, optional, default, description, min, max.",
    ],
    [
        { ok: { type: "boolean", min: 1 } },
        "the argument `ok` has `min` or `max`, which work for a number, a text and a list only.",
    ],
    [
        { n: { type: "number", min: "1" } },
        "the argument `n` needs a number for `min`.",
    ],
    [
        { x: 7 },
        "the argument `x` must be a type name, a list of words, a Schema, or options with `type`.",
    ],
])(
    "names the argument and the valid choices for a wrong shorthand %#",
    (fields, message) => {
        // SAFETY: a plain JavaScript plugin can write a shorthand that no type allows.
        expect(() => args(fields as never)).toThrow(message);
    }
);

const jsonTool = (parameters: Record<string, Schema.Json>) =>
    run(
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "plain",
                tools: [
                    haumea.tool({
                        name: "deploy",
                        description: "Deploy a service.",
                        // SAFETY: the test gives schemas outside the subset too.
                        parameters: parameters as never,
                        run: (given) => Effect.succeed(JSON.stringify(given)),
                    }),
                ],
            })
        )
    );

it("takes a plain JSON Schema as parameters: the model sees it as written, and the host checks the arguments", async () => {
    const parameters = {
        type: "object",
        properties: {
            service: { type: "string", description: "The service." },
            environment: { enum: ["staging", "production"] },
            replicas: { type: "integer", minimum: 1, maximum: 10 },
            tags: { type: "array", items: { type: "string" } },
        },
        required: ["service", "environment"],
        additionalProperties: false,
    };

    const plugin = await jsonTool(parameters);

    const call = (given: Record<string, Schema.Json>) =>
        run(callTool(plugin, "deploy", given));

    expect(plugin.tools[0]?.parameters).toEqual(parameters);
    expect(
        await call({
            service: "checkout",
            environment: "staging",
            replicas: 2,
            tags: ["a"],
        })
    ).toMatchObject({
        isError: false,
        text: '{"service":"checkout","environment":"staging","replicas":2,"tags":["a"]}',
    });

    const fault = async (given: Record<string, Schema.Json>) =>
        (await call(given)).text;

    expect(await fault({ environment: "staging" })).toBe(
        "The arguments of deploy are not valid: `service` is missing."
    );
    expect(await fault({ service: 1, environment: "staging" })).toContain(
        "`service` must be a string."
    );
    expect(await fault({ service: "a", environment: "dev" })).toContain(
        '`environment` must be one of: "staging", "production".'
    );
    expect(
        await fault({ service: "a", environment: "staging", replicas: 11 })
    ).toContain("`replicas` must be at most 10.");
    expect(
        await fault({ service: "a", environment: "staging", replicas: 1.5 })
    ).toContain("`replicas` must be an integer.");
    expect(
        await fault({ service: "a", environment: "staging", tags: ["a", 2] })
    ).toContain("`tags[1]` must be a string.");
    expect(
        await fault({ service: "a", environment: "staging", force: true })
    ).toContain(
        "`force` is not an argument here. The arguments are: service, environment, replicas, tags."
    );
});

it.each([
    [{ type: "string" }, 'its JSON Schema must have "type": "object"'],
    [
        {
            type: "object",
            properties: { a: { type: "string", pattern: "^a" } },
        },
        "`properties.a.pattern` is a keyword the host does not check. It checks: type, properties, required, enum, items, minimum, maximum, additionalProperties, description, title. For more than that, write the arguments with haumea.args or haumea.Schema.",
    ],
    [
        { type: "object", properties: { a: { oneOf: [] } } },
        "`properties.a.oneOf` is a keyword the host does not check",
    ],
    [
        { type: "object", properties: { a: { type: "date" } } },
        "`properties.a.type` must be one of: object, string, number, integer, boolean, array.",
    ],
    [
        { type: "object", additionalProperties: { type: "string" } },
        "`additionalProperties` must be true or false.",
    ],
])(
    "refuses a JSON Schema outside the subset at load %#",
    async (parameters, message) => {
        await expect(jsonTool(parameters)).rejects.toThrow(message);
        await expect(jsonTool(parameters)).rejects.toThrow(
            "The plugin test-plugin did not load: the `parameters` of the tool deploy cannot be used:"
        );
    }
);
