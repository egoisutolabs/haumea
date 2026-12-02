// The starter of `haumea plugin new --service`: a plugin whose tool uses a service of its own, and a test of it.
// It shows what a plugin with a client needs: a service in a Layer (the client a tool uses), a failure with a tag
// (what the agent reads when a call fails), and a test that puts a fake Layer in place of the real one. The same
// text serves the file in `plugins/` and the package of `--package`; only the test's runner differs.

const toolName = (name: string): string =>
    `plugin_${name.replaceAll("-", "_")}_greet`;

/** The plugin file. */
export const servicePluginText = (
    name: string
): string => `// The ${name} plugin: a tool that uses a service of its own. Edit the service and the tool below.
import type { Api } from "@haumea/core/plugin";
import { Context, Data, Effect, Layer, Schema } from "effect";

/** The one failure the tool declares. The agent reads its message as the result of a failed call. */
export class NobodyNamed extends Data.TaggedError("NobodyNamed")<{
    readonly message: string;
}> {}

/** What the tool needs from outside: put your client here. A test gives a fake in its place. */
export class Greeter extends Context.Service<
    Greeter,
    { readonly greet: (person: string) => Effect.Effect<string, NobodyNamed> }
>()("${name}/Greeter") {}

/**
 * The real service. haumea builds this Layer once when it starts to serve, and closes it at shutdown: open a
 * client here with Effect.acquireRelease, and read settings or the host's HttpClient as the Layer needs them.
 */
export const GreeterLive = Layer.succeed(Greeter, {
    greet: (person) =>
        person.trim() === ""
            ? Effect.fail(new NobodyNamed({ message: "Give the name of a person." }))
            : Effect.succeed(\`Hello, \${person.trim()}.\`),
});

/** Build the parts of this plugin. */
export default (haumea: Api) =>
    haumea.plugin({
        name: "${name}",
        layer: GreeterLive,
        // The Policy must allow this tool before an agent can call it: haumea policy tool ${toolName(name)} read
        tools: [
            haumea.tool({
                name: "${toolName(name)}",
                description: "Greet a person by name.",
                parameters: Schema.Struct({ person: Schema.String }),
                // This tool only reads, so a failure of it changed nothing. A tool that writes leaves \`readOnly\`
                // out: its failure is then an unknown outcome for a person to check, unless the tool lists the
                // error's tag in \`changedNothing: ["NobodyNamed"]\`.
                readOnly: true,
                run: ({ person }) =>
                    Effect.flatMap(Greeter, (greeter) => greeter.greet(person)),
            }),
        ],
    });
`;

/** How a test file gets its runner and its assertions: Node's own in a home, Vitest in a package. */
interface Runner {
    readonly imports: ReadonlyArray<string>;
    readonly plugin: string;
    readonly header: ReadonlyArray<string>;
    /** The start of one test, up to its Effect, and what closes it. */
    readonly test: (title: string) => string;
    readonly end: string;
}

const HOME = (name: string): Runner => ({
    header: [
        `// Tests of the ${name} plugin. Run them with: haumea plugin test ${name}`,
        "// They use Node's own test runner and haumea's testing kit. Nothing is installed, and no model runs.",
    ],
    imports: ['import assert from "node:assert/strict";'],
    plugin: `./${name}.ts`,
    // `effectTest` is one test of Node's runner whose body is an Effect, in a scope that closes when it ends.
    test: (title) => `effectTest(${JSON.stringify(title)},`,
    end: ");",
});

const PACKAGE: Runner = {
    header: [
        "// Check the tool with its real Layer, with a fake one, and its declared failure.",
    ],
    imports: [
        'import assert from "node:assert/strict";',
        'import { test } from "vitest";',
    ],
    plugin: "../src/index.ts",
    // `run` gives the Effect a scope and answers a promise, which Vitest waits for.
    test: (title) => `test(${JSON.stringify(title)}, () =>\n    run(`,
    end: "));",
};

/** The test file: the real Layer, a fake Layer, and the declared failure. */
const testText = (name: string, runner: Runner, kit: string): string =>
    [
        ...runner.header,
        ...runner.imports,
        `import { ${["callTool", kit, "loadPlugin", "runTool", "startPlugin"].sort().join(", ")} } from "@haumea/core/testing";`,
        'import { Effect, Layer } from "effect";',
        `import plugin, { Greeter, NobodyNamed } from "${runner.plugin}";`,
        "",
        `const TOOL = "${toolName(name)}";`,
        "",
        "// Each test is one Effect. Its scope closes when the test ends, and with it the plugin's Layer.",
        runner.test("the tool greets through the plugin's own Layer"),
        "    Effect.gen(function* () {",
        "        const loaded = yield* loadPlugin(plugin);",
        '        const output = yield* callTool(loaded, TOOL, { person: "Ana" });',
        "",
        '        assert.equal(output.text, "Hello, Ana.");',
        "        assert.equal(output.isError, false);",
        "    })",
        runner.end,
        "",
        runner.test(
            "a fake Layer takes the place of the service, and the real one is never built"
        ),
        "    Effect.gen(function* () {",
        "        const loaded = yield* loadPlugin(plugin);",
        "        const asked: Array<string> = [];",
        "",
        "        yield* startPlugin(loaded, {",
        "            layer: Layer.succeed(Greeter, {",
        "                greet: (person) =>",
        "                    Effect.sync(() => {",
        "                        asked.push(person);",
        "",
        '                        return "Hi from the fake.";',
        "                    }),",
        "            }),",
        "        });",
        "",
        '        const output = yield* callTool(loaded, TOOL, { person: "Ana" });',
        "",
        '        assert.equal(output.text, "Hi from the fake.");',
        '        assert.deepEqual(asked, ["Ana"]);',
        "    })",
        runner.end,
        "",
        runner.test(
            "the declared failure is the tool's own error, and a failed call for the agent"
        ),
        "    Effect.gen(function* () {",
        "        const loaded = yield* loadPlugin(plugin);",
        "",
        "        // The typed run keeps the error as the class the plugin declared.",
        '        const failure = yield* runTool(loaded, TOOL, { person: " " }).pipe(Effect.flip);',
        "",
        "        assert.ok(failure instanceof NobodyNamed);",
        "",
        "        // The agent reads the message. The tool only reads, so the failure changed nothing.",
        '        const output = yield* callTool(loaded, TOOL, { person: " " });',
        "",
        "        assert.equal(output.isError, true);",
        '        assert.equal(output.text, "Give the name of a person.");',
        "        assert.equal(output.unknownOutcome, undefined);",
        "    })",
        runner.end,
        "",
    ].join("\n");

/** The test next to a starter in `plugins/`: Node's own runner, under `haumea plugin test`. */
export const serviceTestText = (name: string): string =>
    testText(name, HOME(name), "effectTest");

/** The test of a package starter: Vitest, which the package installs. */
export const servicePackageTestText = (name: string): string =>
    testText(name, PACKAGE, "run");

/** The tool of the starter, for the texts that name it. */
export const serviceToolName = toolName;
