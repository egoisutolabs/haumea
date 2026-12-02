// Check with the real TypeScript compiler that a plugin is typed with no annotation: the arguments from the
// Schema, the errors, and what each part requires. A right plugin compiles; each wrong one is an error that names
// what is wrong: a function that answers a plain value or a promise (with what to write), a service nobody
// provides (with the part and the service), a hook that answers the wrong data, a Layer that does not give what
// the tools need.
import { spawnSync } from "node:child_process";
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, expect, it, onTestFinished } from "vitest";

const examples = fileURLToPath(new URL("..", import.meta.url));
const root = fileURLToPath(new URL("../..", import.meta.url));

const PLUGIN = `import { type Api, CurrentTicket, PluginData, Settings, ToolCall } from "@haumea/core/plugin";
import { Context, Data, Effect, Layer, Schema } from "effect";

class RotaSettings extends Settings<RotaSettings>()("rota", Schema.Struct({ url: Schema.String, retries: Schema.Number })) {}
class Rota extends Context.Service<Rota, { readonly onCall: (team: string) => Effect.Effect<string, RotaDown> }>()("rota/Rota") {}
class Billing extends Context.Service<Billing, { readonly total: number }>()("rota/Billing") {}
class RotaDown extends Data.TaggedError("RotaDown")<{ readonly message: string }> {}

const RotaLive = Layer.effect(Rota, Effect.map(RotaSettings, ({ url }) => ({ onCall: (team: string) => Effect.succeed(url + team) })));
const BillingLive = Layer.succeed(Billing, { total: 1 });

export const unused = [BillingLive, PluginData];

export default (haumea: Api) =>
    haumea.configure({
        settings: RotaSettings,
        layer: RotaLive,
        tools: [
            haumea.tool({
                name: "rota_on_call",
                description: "Who is on call.",
                parameters: Schema.Struct({ team: Schema.String, limit: Schema.optionalKey(Schema.Number) }),
                run: ({ team, limit }) =>
                    Effect.gen(function* () {
                        const name: string = team;
                        const most: number | undefined = limit;
                        const { retries } = yield* RotaSettings;
                        const call = yield* ToolCall;
                        const ticket = yield* CurrentTicket;
                        const person = yield* (yield* Rota).onCall(name);
                        // MARKER

                        return [person, most, retries.toFixed(0), call.id, ticket.title].join(" ");
                    }),
                changedNothing: ["RotaDown"],
            }),
        ],
        hooks: haumea.hooks({
            toolCall: ({ call }) => Effect.succeed(call.tool === "x" ? { deny: "no" } : undefined),
        }),
        commands: [
            haumea.command({
                name: "rota",
                description: "Print who is on call.",
                run: ([team = "ops"]) => Effect.flatMap(Rota, (rota) => Effect.asVoid(rota.onCall(team))),
            }),
        ],
    });
`;

/** One changed line of the plugin, and the compiler's words for it. */
const WRONG = [
    // The arguments are those of the Schema.
    [
        "// MARKER",
        "const wrong = team.toFixed(2);",
        "Property 'toFixed' does not exist on type 'string'",
    ],
    [
        "// MARKER",
        "const wrong = limit.toFixed(2);",
        "'limit' is possibly 'undefined'",
    ],
    // The settings are those of the settings class, and the services expose only what they have.
    [
        "// MARKER",
        "const wrong = retries.length;",
        "Property 'length' does not exist on type 'number'",
    ],
    [
        "// MARKER",
        "const wrong = ticket.mandate;",
        "Property 'mandate' does not exist",
    ],
    [
        "// MARKER",
        "const wrong = call.signal;",
        "Property 'signal' does not exist",
    ],
    // A tool that requires a service nobody provides: the error says so, and names the service.
    [
        "// MARKER",
        "const wrong = (yield* Billing).total;",
        "A part of this plugin requires a service that neither its Layer nor haumea provides. Missing",
    ],
    ["// MARKER", "const wrong = (yield* Billing).total;", "Billing"],
    // The error names the part that lacks the service.
    [
        "// MARKER",
        "const wrong = (yield* Billing).total;",
        '"the tool rota_on_call": Billing',
    ],
    // Two parts that lack a service are both named, each with its service.
    [
        "layer: RotaLive,",
        "layer: BillingLive,",
        '"the tool rota_on_call": Rota',
    ],
    ["layer: RotaLive,", "layer: BillingLive,", '"the command rota": Rota'],
    // A command that says it needs no Layer gets none of the Layer's services.
    [
        'description: "Print who is on call.",',
        'description: "Print who is on call.", layer: false,',
        '"the command rota": Rota',
    ],
    // A function that answers a plain value or a promise: the error says what to write.
    [
        'run: ([team = "ops"]) => Effect.flatMap(Rota, (rota) => Effect.asVoid(rota.onCall(team))),',
        'run: ([team = "ops"]) => console.log(team),',
        "`run` must return an Effect. Write Effect.succeed(value) for a value, Effect.promise(() => promise) or Effect.tryPromise(() => promise) for a promise. It returns",
    ],
    [
        'run: ([team = "ops"]) => Effect.flatMap(Rota, (rota) => Effect.asVoid(rota.onCall(team))),',
        'run: async ([team = "ops"]) => console.log(team),',
        "`run` must return an Effect. Write Effect.succeed(value) for a value, Effect.promise(() => promise) or Effect.tryPromise(() => promise) for a promise. It returns",
    ],
    [
        'toolCall: ({ call }) => Effect.succeed(call.tool === "x" ? { deny: "no" } : undefined),',
        'toolCall: ({ call }) => (call.tool === "x" ? { deny: "no" } : undefined),',
        "`toolCall` must return an Effect. Write Effect.succeed(value)",
    ],
    // A Layer that does not give what the tools need.
    [
        "layer: RotaLive,",
        "layer: BillingLive,",
        "A part of this plugin requires a service that neither its Layer nor haumea provides. Missing",
    ],
    // A Layer that requires what haumea does not give to a Layer: the call is not there when it is built.
    [
        "Effect.map(RotaSettings, ({ url }) =>",
        "Effect.map(Effect.zip(RotaSettings, ToolCall), ([{ url }]) =>",
        "A part of this plugin requires a service that neither its Layer nor haumea provides. Missing",
    ],
    // A failure that is no tagged error.
    [
        "const person = yield* (yield* Rota).onCall(name);",
        'const person = yield* Effect.fail("down");',
        "A failure of `run` needs a `_tag`: make each error a class of Data.TaggedError, or catch it in `run`. This failure has none",
    ],
    // A tag in \`changedNothing\` that the tool cannot fail with.
    [
        'changedNothing: ["RotaDown"],',
        'changedNothing: ["RotaGone"],',
        "A tag in changedNothing is not the tag of a failure of this tool. Unknown",
    ],
    // A tool that answers something that is no text.
    [
        'return [person, most, retries.toFixed(0), call.id, ticket.title].join(" ");',
        "return [person, most, retries, call.id, ticket.title].length;",
        "`run` succeeds with a text, or with { text, isError, unknownOutcome, data }. This one succeeds with",
    ],
    // A hook that answers the wrong data.
    [
        '{ deny: "no" }',
        "{ refuse: true }",
        "A toolCall hook answers nothing, { deny: text } or { confirm: text }. This one answers",
    ],
    [
        '{ deny: "no" }',
        "{ deny: 7 }",
        "A toolCall hook answers nothing, { deny: text } or { confirm: text }. This one answers",
    ],
    // A hook that reads the call of a tool: a hook has the Ticket, and no ToolCall.
    [
        'Effect.succeed(call.tool === "x" ? { deny: "no" } : undefined)',
        'Effect.as(ToolCall, call.tool === "x" ? { deny: "no" } : undefined)',
        "A part of this plugin requires a service that neither its Layer nor haumea provides. Missing",
    ],
] as const;

// Before 2026-12-01 the folders were made inside `examples/`: a run that was interrupted left one behind, and
// the lint read it. A folder left by such a run is removed here.
beforeAll(() => {
    for (const name of readdirSync(examples))
        if (name.startsWith(".effect-types-"))
            rmSync(join(examples, name), { recursive: true, force: true });
});

const compile = (source: string) => {
    // In the temporary directory of the system, so that an interrupted run leaves nothing in the repository.
    // The links give the folder the two packages an example imports, `effect` and `@haumea/core`, and the
    // package file makes it a module as the examples are.
    const dir = mkdtempSync(
        join(realpathSync(tmpdir()), "haumea-effect-types-")
    );

    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, "node_modules", "@haumea"), { recursive: true });
    symlinkSync(
        join(root, "node_modules", "effect"),
        join(dir, "node_modules", "effect"),
        "dir"
    );
    symlinkSync(
        join(examples, "node_modules", "@haumea", "core"),
        join(dir, "node_modules", "@haumea", "core"),
        "dir"
    );
    writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
    writeFileSync(join(dir, "plugin.ts"), source);
    writeFileSync(
        join(dir, "tsconfig.json"),
        JSON.stringify({
            extends: join(root, "tsconfig.base.json"),
            compilerOptions: {
                noUnusedLocals: false,
                typeRoots: [join(root, "node_modules", "@types")],
            },
            include: ["plugin.ts"],
        })
    );

    const compiler = fileURLToPath(
        new URL("bin/tsc", import.meta.resolve("typescript/package.json"))
    );

    const result = spawnSync(
        process.execPath,
        [compiler, "-p", join(dir, "tsconfig.json"), "--pretty", "false"],
        { encoding: "utf8" }
    );

    if (result.error !== undefined) throw result.error;

    return { status: result.status, text: result.stdout };
};

it("types a plugin with no annotation and no cast", () => {
    expect(compile(PLUGIN)).toEqual({ status: 0, text: "" });
});

it.each(WRONG)("refuses `%s` → `%s`", (from, to, message) => {
    expect(PLUGIN).toContain(from);

    const result = compile(
        PLUGIN.replace(from, from === "// MARKER" ? `${to}\n void wrong;` : to)
    );

    expect(result.status).not.toBe(0);
    expect(result.text).toContain(message);
    // The error is in the plugin's file, and nowhere in haumea's own.
    expect(
        result.text
            .split("\n")
            .filter((line) => /^\S+\(\d+,\d+\): error/.test(line))
            .every((line) => line.includes("/plugin.ts("))
    ).toBe(true);
});
