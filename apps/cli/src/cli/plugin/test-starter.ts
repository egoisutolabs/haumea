// The test file that `haumea plugin new` writes next to a starter: one test for each chosen part, on Node's own
// test runner with haumea's testing kit. Each test is an Effect, run by `effectTest`. `haumea plugin test` runs the
// file with nothing installed.

const TESTS = {
    "--tool": (name: string) => {
        const tool = `plugin_${name.replaceAll("-", "_")}_echo`;

        return `
effectTest(
    "the echo tool repeats its text",
    Effect.gen(function* () {
        const output = yield* callTool(yield* load, "${tool}", { text: "hello" });

        assert.equal(output.text, "hello");
        assert.equal(output.isError, false);
    })
);

effectTest(
    "the Policy decides whether an agent can call the tool",
    Effect.gen(function* () {
        const plugin = yield* load;
        const call = { tool: "${tool}", args: { text: "hello" } };

        // No rule names the tool: the call is denied and the tool does not run.
        const denied = yield* guardToolCall(plugin, { ...call, policy: { tools: [] } });

        assert.equal(denied.tier, "deny");
        assert.equal(denied.output, undefined);

        // A rule gives it a tier: read, auto, confirm or deny. \`haumea policy tool ${tool} read\` writes this rule.
        const allowed = yield* guardToolCall(plugin, {
            ...call,
            policy: { tools: [{ tool: "${tool}", tier: "read" }] },
        });

        assert.equal(allowed.output?.text, "hello");
    })
);
`;
    },
    "--hook": () => `
effectTest(
    "the hook refuses a tool whose name ends in _delete",
    Effect.gen(function* () {
        const plugin = yield* load;

        // The answer is { deny } with the refusal as the agent reads it, { confirm } when a person must approve
        // the call, or nothing when the call passes.
        const refused = yield* checkToolCall(plugin, {
            ticket: { id: "ticket-1", title: "A test" },
            call: { id: "call-1", tool: "files_delete", args: {} },
            tier: "auto",
        });

        assert.ok(refused !== undefined && "deny" in refused);
        assert.match(refused.deny, /This setup does not allow deletion\\./);
        assert.equal(
            yield* checkToolCall(plugin, {
                ticket: { id: "ticket-1", title: "A test" },
                call: { id: "call-2", tool: "files_read", args: {} },
                tier: "read",
            }),
            undefined
        );
    })
);
`,
    "--command": (name: string) => `
effectTest(
    "the command prints its words",
    Effect.gen(function* () {
        assert.deepEqual(yield* runCommand(yield* load, "${name}", ["hello", "there"]), [
            "hello there",
        ]);
    })
);
`,
    "--source": () => `
effectTest(
    "the Source admits an event only with its secret",
    Effect.gen(function* () {
        const [source] = (yield* load).sources;

        assert.ok(source);

        const body = { thread: "ops", text: "hello" };

        assert.equal((yield* postSource(source, { secret: "s3cret" }, body)).status, 401);

        const accepted = yield* postSource(source, { secret: "s3cret" }, body, {
            headers: { "x-haumea-token": "s3cret" },
        });

        // The body of a refusal says why: a wrong answer of \`receive\` names the field and the fields that exist.
        assert.equal(accepted.status, 202, JSON.stringify(accepted.body));
        assert.equal(accepted.admitted.length, 1);
    })
);
`,
} as const;

const HELPERS = {
    "--tool": ["callTool", "guardToolCall"],
    "--hook": ["checkToolCall"],
    "--command": ["runCommand"],
    "--source": ["postSource"],
} as const;

const PARTS = ["--source", "--tool", "--hook", "--command"] as const;

/**
 * The ending of the TypeScript plugin that the test imports. It is not written into the import below as one
 * text: the build of this package turns every `from "./<file>.ts"` of its source into `.js`, and would so change
 * the text of the starter's test, too, into an import of a file that does not exist.
 */
const TS = ".ts";

/**
 * Render the test file of a starter: one test for each chosen part, on Node's own test runner. It imports the
 * testing kit by its public name, which `haumea plugin test` resolves to the installed haumea.
 */
export const starterTestText = (
    name: string,
    selected: ReadonlySet<string>,
    typescript: boolean
): string => {
    const chosen = PARTS.filter((part) => selected.has(part));

    const helpers = [
        ...chosen.flatMap((part) => HELPERS[part]),
        "effectTest",
        "loadPlugin",
    ].sort();

    return [
        ...(typescript ? [] : ["// @ts-check"]),
        `// Tests of the ${name} plugin. Run them with: haumea plugin test ${name}`,
        "// They use Node's own test runner and haumea's testing kit. Nothing is installed, and no model runs.",
        "// Each test is an Effect: `effectTest` runs it, and a `yield*` of a helper gives the helper's answer.",
        'import assert from "node:assert/strict";',
        `import { ${helpers.join(", ")} } from "@haumea/core/testing";`,
        'import { Effect } from "effect";',
        ...(typescript ? [`import plugin from "./${name}${TS}";`] : []),
        "",
        "// Each test loads the plugin through the checks of haumea's own loader.",
        typescript
            ? "const load = loadPlugin(plugin);"
            : `const load = loadPlugin(new URL("./${name}.mjs", import.meta.url));`,
        ...chosen.map((part) => TESTS[part](name).trimEnd()),
        "",
    ].join("\n");
};
