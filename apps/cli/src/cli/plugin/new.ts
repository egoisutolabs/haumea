// `haumea plugin new`: write a starter that the setup loads without a build step, with a test file next to it, or
// with `--package` a standalone package in a new directory. Both use the same example parts, and neither replaces
// a file that is there.
import { randomUUID } from "node:crypto";
import {
    linkSync,
    mkdirSync,
    rmSync,
    writeFileSync,
    existsSync,
    readFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { PACKAGE_ROOT } from "@haumea/core/app/home.ts";
import { Schema } from "effect";
import { paths, Problem, type Context } from "../context.ts";
import {
    servicePackageTestText,
    servicePluginText,
    serviceTestText,
    serviceToolName,
} from "./service-starter.ts";
import { starterTestText } from "./test-starter.ts";
import { preparePluginTypes } from "./types.ts";

const SOURCE = (name: string) => `
    // Add an instance with: haumea source add ${name} <id>.
    // Set its secret in the config as env:YOUR_SECRET.
    sources: [haumea.source({
        kind: "${name}",
        description: "Events from ${name}.",
        settings: Schema.Struct({ secret: Schema.String }),
        setup: (prefix) => ({
            settings: { secret: \`env:\${prefix}_SECRET\` },
            policy: { allowed: [], bots: [], admission: {} },
            people: true,
            next: "Send events to <route> with the x-haumea-token header.",
        }),
        secret: (settings) => settings.secret,
        // Requests send x-haumea-token and a JSON body with thread and text.
        // Ignore events without a string thread and text by answering nothing.
        receive: (body) => {
            const event = Schema.decodeUnknownOption(Schema.Struct({
                thread: Schema.String,
                text: Schema.String,
            }))(body);
            return Effect.succeed(event._tag === "Some" ? event.value : undefined);
        },
    })],`;

const TOOL = (name: string) => `
    // The Policy must allow this tool before an agent can call it.
    tools: [haumea.tool({
        name: "plugin_${name.replaceAll("-", "_")}_echo",
        description: "Repeat a text.",
        parameters: Schema.Struct({ text: Schema.String }),
        readOnly: true,
        // \`run\` returns an Effect: Effect.succeed(value) for a value you have,
        // Effect.tryPromise(() => fetch(...)) for a promise.
        run: ({ text }) => Effect.succeed(text),
    })],`;

const HOOK = `
    hooks: haumea.hooks({
        // A hook can refuse a call ({ deny }) or ask a person first ({ confirm }).
        // It can never allow a call: the Policy still decides every tool call.
        toolCall: (event) =>
            Effect.succeed(
                event.call.tool.endsWith("_delete")
                    ? { deny: "This setup does not allow deletion." }
                    : undefined
            ),
    }),`;

const COMMAND = (name: string) => `
    // Run this with: haumea ${name} hello.
    commands: [haumea.command({
        name: "${name}",
        description: "Print the words given to ${name}.",
        // The command line is the service CurrentCommand: its \`say\` prints one text.
        run: (words) =>
            Effect.flatMap(haumea.CurrentCommand, (command) =>
                command.say(words.join(" "))
            ),
    })],`;

/** Render the chosen plugin parts with typed authoring support. */
const pluginText = (
    name: string,
    selected: ReadonlySet<string>,
    typescript: boolean
): string => {
    // A Source and a tool describe values with a Schema; a hook and a command need Effect alone.
    const schema = selected.has("--source") || selected.has("--tool");

    return [
        typescript
            ? `// The ${name} plugin. Edit the parts below for your setup.`
            : "// @ts-check",
        typescript
            ? 'import type { Api } from "@haumea/core/plugin";'
            : `// The ${name} plugin. Edit the parts below for your setup.`,
        "// Every function of a plugin returns an Effect: a description of work that haumea runs.",
        `import { Effect${schema ? ", Schema" : ""} } from "effect";`,
        "",
        typescript
            ? "/** Build the parts of this plugin. */"
            : '/** @param {import("@haumea/core/plugin").Api} haumea */',
        `export default (haumea${typescript ? ": Api" : ""}) => haumea.plugin({`,
        `    name: "${name}",`,
        selected.has("--source") ? SOURCE(name) : undefined,
        selected.has("--tool") ? TOOL(name) : undefined,
        selected.has("--hook") ? HOOK : undefined,
        selected.has("--command") ? COMMAND(name) : undefined,
        "});\n",
    ]
        .filter((line) => line !== undefined)
        .join("\n");
};

/** Publish a new plugin atomically, and never replace an existing file. */
export const publishPluginFile = (file: string, text: string): void => {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID()}.tmp`;

    try {
        writeFileSync(temporary, text, { flag: "wx", mode: 0o600 });
        linkSync(temporary, file);
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
        )
            throw new Problem(
                `The file ${file} already exists. It was not changed.`
            );
        throw error;
    } finally {
        rmSync(temporary, { force: true });
    }
};

/** Write selected parts, or a Source and a tool by default, and a test of them, without replacing a file. */
export const newPlugin = (
    context: Context,
    words: ReadonlyArray<string>,
    reserved: ReadonlySet<string>
): void => {
    const [name = "", ...given] = words;
    // `--service` chooses the starter with a service of its own in a Layer: the file, or the package.
    const service = given.includes("--service");
    const flags = given.filter((flag) => flag !== "--service");

    if (given.includes("--effect"))
        throw new Problem(
            "`--effect` is gone: every starter is written with Effect now, since it is the one way to write a plugin. Leave the flag out. `--service` writes the starter with a service in a Layer and a test with a fake Layer."
        );

    if (/^[a-z][a-z0-9-]{0,31}$/.test(name) && flags[0] === "--package") {
        if (flags.length > 2 || flags[1]?.startsWith("--"))
            throw new Problem(
                "Usage: haumea plugin new <name> [--service] --package [directory]"
            );

        return newPluginPackage(context, name, flags[1], service);
    }

    if (
        !/^[a-z][a-z0-9-]{0,31}$/.test(name) ||
        flags.some(
            (flag) =>
                !["--tool", "--hook", "--command", "--source", "--ts"].includes(
                    flag
                )
        )
    )
        throw new Problem(
            "Usage: haumea plugin new <name> [--tool] [--hook] [--command] [--source] [--ts] | --service | [--service] --package [directory]; use a lowercase name of at most 32 letters, digits or hyphens."
        );

    if (service) {
        // The service starter is one whole example, always in TypeScript: the types of its service are the point.
        if (flags.some((flag) => flag !== "--ts"))
            throw new Problem(
                "`--service` writes one starter: a tool with a typed failure, a Layer with one service, and a test with a fake Layer. It takes no `--tool`, `--hook`, `--command` or `--source`: add those parts to the file, as docs/012 shows each."
            );

        return publishStarter(
            context,
            name,
            "ts",
            servicePluginText(name),
            serviceTestText(name)
        );
    }

    if (flags.includes("--command") && reserved.has(name))
        throw new Problem(`The command ${name} belongs to haumea.`);

    const parts = flags.filter((flag) => flag !== "--ts");

    const selected = new Set(
        parts.length === 0 ? ["--source", "--tool"] : parts
    );

    const typescript = flags.includes("--ts");

    publishStarter(
        context,
        name,
        typescript ? "ts" : "mjs",
        pluginText(name, selected, typescript),
        starterTestText(name, selected, typescript)
    );
};

/** Write a starter and its test into `plugins/`, with the editor's types. Neither replaces a file that is there. */
const publishStarter = (
    context: Context,
    name: string,
    extension: "ts" | "mjs",
    text: string,
    testText: string
): void => {
    const directory = join(paths(context).directory, "plugins");
    const file = join(directory, `${name}.${extension}`);
    const test = join(directory, `${name}.test.${extension}`);

    for (const taken of [file, test])
        if (existsSync(taken))
            throw new Problem(
                `The file ${taken} already exists. It was not changed.`
            );
    const editor = preparePluginTypes(context);
    editor();
    publishPluginFile(file, text);
    publishPluginFile(test, testText);

    context.say(
        `Created ${file} and its test ${test}. Edit them, then run haumea plugin test ${name} and haumea plugin list.`
    );
};

const Core = Schema.Struct({
    version: Schema.String,
    dependencies: Schema.Struct({ effect: Schema.String }),
});

const json = (value: Schema.Json) => `${JSON.stringify(value, null, 4)}\n`;

/** The test of the package starter: Vitest, with `run` to give each test's Effect a scope and a promise. */
const packageTest = (
    name: string
): string => `// Check the public tool and the Source's shared-secret boundary.
import { callTool, loadPlugin, postSource, run } from "@haumea/core/testing";
import { Effect } from "effect";
import { expect, it } from "vitest";
import plugin from "../src/index.ts";

it("repeats the requested text", () =>
    run(
        Effect.gen(function* () {
            const loaded = yield* loadPlugin(plugin);

            expect(
                yield* callTool(loaded, "plugin_${name.replaceAll("-", "_")}_echo", { text: "hello" })
            ).toMatchObject({ text: "hello", isError: false });
        })
    ));

it("admits an event only with the Source secret", () =>
    run(
        Effect.gen(function* () {
            const loaded = yield* loadPlugin(plugin);
            const source = loaded.sources[0];

            if (source === undefined) throw new Error("Missing Source");

            const body = { thread: "ops", text: "hello" };

            expect(
                (yield* postSource(source, { secret: "test" }, body)).status
            ).toBe(401);

            const accepted = yield* postSource(source, { secret: "test" }, body, {
                headers: { "x-haumea-token": "test" },
            });

            expect(accepted.status).toBe(202);
            expect(accepted.admitted).toHaveLength(1);
        })
    ));
`;

/** The parts of a package starter that differ by its kind: a Source and a tool, or a tool with a service. */
const packageForm = (name: string, service: boolean) =>
    service
        ? {
              index: servicePluginText(name),
              test: servicePackageTestText(name),
              what: "A tool for haumea with a service of its own: a service in a Layer, a typed failure, and a test with a fake Layer.",
              tool: serviceToolName(name),
              source: false,
          }
        : {
              index: pluginText(name, new Set(["--source", "--tool"]), true),
              test: packageTest(name),
              what: "A Source and a tool for haumea.",
              tool: `plugin_${name.replaceAll("-", "_")}_echo`,
              source: true,
          };

/** Render a package against the installed core's public plugin and testing entries. */
const packageFiles = (name: string, service: boolean) => {
    const form = packageForm(name, service);

    const core = Schema.decodeUnknownSync(Schema.fromJsonString(Core))(
        readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")
    );

    return {
        "package.json": json({
            name,
            version: "0.1.0",
            type: "module",
            description: `A haumea plugin for ${name}.`,
            keywords: ["haumea"],
            files: ["dist"],
            exports: {
                ".": { types: "./dist/index.d.ts", default: "./dist/index.js" },
            },
            scripts: {
                build: "tsc",
                // The tests are checked too: `tsconfig.test.json` adds `test/` to what `tsconfig.json` builds.
                typecheck: "tsc --noEmit -p tsconfig.test.json",
                test: "vitest run",
                prepack: "npm run build",
            },
            peerDependencies: {
                "@haumea/core": `^${core.version}`,
                effect: core.dependencies.effect,
            },
            devDependencies: {
                "@types/node": "^22.20.5",
                typescript: "^7.0.2",
                vitest: "^5.1.0",
            },
            engines: { node: ">=22.19.0" },
        }),
        "src/index.ts": form.index,
        "tsconfig.json": json({
            compilerOptions: {
                // Node 22, the oldest that haumea runs on, has all of ES2023.
                target: "ES2023",
                module: "NodeNext",
                strict: true,
                types: ["node"],
                skipLibCheck: true,
                declaration: true,
                outDir: "dist",
                rootDir: "src",
                rewriteRelativeImportExtensions: true,
            },
            include: ["src"],
        }),
        "tsconfig.test.json": json({
            extends: "./tsconfig.json",
            compilerOptions: { noEmit: true, rootDir: "." },
            include: ["src", "test"],
        }),
        ".gitignore": "node_modules/\ndist/\n*.tgz\n",
        "test/index.test.ts": form.test,
        "README.md": `# ${name}

${form.what} Edit src/index.ts for your provider.

Run npm install, npm run typecheck (it checks src/ and test/), npm test, and npm run build.
The package uses the public @haumea/core/plugin and @haumea/core/testing entries.

## Where @haumea/core comes from

@haumea/core and effect are peer dependencies: this package does not bring its own copy.
In a home, haumea provides both: the plugin runs on the haumea that loads it, so the two
share one runtime. haumea plugin add and haumea plugin update install no peer dependency
into the home and ask no registry for one; name any other package your plugin needs in
dependencies. For npm install in this folder (the types and the tests) npm takes them
from your npm registry. When your registry does not have @haumea/core, install it from a
haumea checkout: npm install --no-save <checkout>/packages/core
Keep effect compatible with the version your haumea runs.

## Try it in your haumea before you publish

\`\`\`sh
npm run build
haumea plugin add .
\`\`\`

The second command installs a copy of this folder into your home, as npm would install the
published package, and records where it came from. Then \`haumea plugin check\` loads it, and
\`haumea ask --offline\` runs its tool with no model. After a change here, build again and run
\`haumea plugin update ${name}\`. \`haumea plugin remove ${name}\` takes it out.

## Publish

Publish the package to your npm registry with npm publish. Then install it into a home:

\`\`\`sh
HAUMEA_HOME=~/.config/haumea haumea plugin add ${name}
haumea plugin list
${form.source ? `haumea source add ${name} oncall\nhaumea secret set ONCALL_SECRET\n` : ""}haumea policy tool ${form.tool} read
haumea doctor
\`\`\`

${form.source ? "Source setup writes an env:ONCALL_SECRET reference and an empty admission policy.\nSet your Policy before accepting events. Send events to /sources/oncall with the\nx-haumea-token header. " : ""}Every tool call still needs its own Policy rule.
Restart haumea to load the plugin. Use haumea plugin disable ${name} to turn it off.
`,
    };
};

/** Write a package starter in the chosen directory, or under its name in the current directory. */
const newPluginPackage = (
    context: Context,
    name: string,
    directory = name,
    service = false
): void => {
    const target = resolve(context.cwd, directory);
    const files = packageFiles(name, service);
    mkdirSync(dirname(target), { recursive: true });

    try {
        mkdirSync(target);
    } catch (error) {
        if (
            error instanceof Error &&
            "code" in error &&
            error.code === "EEXIST"
        )
            throw new Problem(
                `The directory ${target} already exists. It was not changed.`
            );
        throw error;
    }

    try {
        for (const [path, text] of Object.entries(files)) {
            const file = join(target, path);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, text, { flag: "wx" });
        }
    } catch (error) {
        rmSync(target, { recursive: true, force: true });
        throw error;
    }

    context.say(
        `Created package ${name} at ${target}. Run npm install, npm run typecheck and npm test there.`
    );
};
