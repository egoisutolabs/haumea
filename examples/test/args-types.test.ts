// Check with the real TypeScript compiler that the short form of arguments types `run` in a `.mjs` file
// with `// @ts-check`: the right uses pass, and each wrong use is an error on its own line.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it, onTestFinished } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));

const PLUGIN = `// @ts-check
/** @param {import("@haumea/core/plugin").Api} haumea */
export default (haumea) =>
    haumea.plugin({
        name: "typed",
        tools: [
            haumea.tool({
                name: "incident_open",
                description: "Open an incident.",
                parameters: haumea.args({
                    service: "string",
                    count: "number?",
                    severity: ["sev1", "sev2"],
                    dryRun: { type: "boolean", default: false, description: "Only say what would happen." },
                    tags: "string[]",
                    window: haumea.args({ from: "string", to: "string?" }),
                }),
                run: ({ service, count, severity, dryRun, tags, window }) => haumea.Effect.gen(function* () {
                    const call = yield* haumea.ToolCall;
                    const ticket = yield* haumea.CurrentTicket;
                    /** @type {string} */
                    const name = service;
                    /** @type {number | undefined} */
                    const howMany = count;
                    /** @type {"sev1" | "sev2"} */
                    const level = severity;
                    /** @type {boolean} */
                    const dry = dryRun;
                    /** @type {ReadonlyArray<string>} */
                    const labels = tags;
                    /** @type {string | undefined} */
                    const until = window.to;

                    yield* call.progress(ticket.id);

                    return { text: [name, howMany, call.id, until, dry, labels.length, window.from].join(" "), data: { level } };
                }),
            }),
        ],
    });
`;

/** One wrong line in place of the marker, and the compiler's words for it. */
const WRONG = [
    [
        "const wrong = service.toFixed(2);",
        "Property 'toFixed' does not exist on type 'string'",
    ],
    ["const wrong = count.toFixed(2);", "'count' is possibly 'undefined'"],
    ['const wrong = severity === "sev9";', "have no overlap"],
    [
        "const wrong = tags.toUpperCase();",
        "Property 'toUpperCase' does not exist on type 'readonly string[]'",
    ],
    ["const wrong = window.until;", "Property 'until' does not exist"],
    ["const wrong = ticket.mandate;", "Property 'mandate' does not exist"],
] as const;

const compile = (source: string) => {
    const dir = mkdtempSync(join(tmpdir(), "haumea-args-types-"));

    onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
    writeFileSync(join(dir, "plugin.mjs"), source);
    writeFileSync(
        join(dir, "jsconfig.json"),
        JSON.stringify({
            extends: join(root, "tsconfig.base.json"),
            compilerOptions: {
                allowJs: true,
                checkJs: true,
                // The plugin file is checked; JavaScript of installed packages is not read as source.
                maxNodeModuleJsDepth: 0,
                typeRoots: [join(root, "node_modules", "@types")],
                paths: {
                    "@haumea/core/plugin": [
                        join(root, "packages/core/src/plugin.ts"),
                    ],
                },
            },
            include: ["plugin.mjs"],
        })
    );

    const compiler = fileURLToPath(
        new URL("bin/tsc", import.meta.resolve("typescript/package.json"))
    );

    const result = spawnSync(
        process.execPath,
        [compiler, "-p", join(dir, "jsconfig.json"), "--pretty", "false"],
        {
            encoding: "utf8",
        }
    );

    if (result.error !== undefined) throw result.error;

    return { status: result.status, text: result.stdout };
};

it("types `run` from the short form in a JavaScript plugin", () => {
    expect(compile(PLUGIN)).toEqual({ status: 0, text: "" });
});

it.each(WRONG)("reports `%s` on its own line", (line, message) => {
    const marker = "yield* call.progress(ticket.id);";

    const result = compile(
        PLUGIN.replace(marker, `${line}\n                    ${marker}`)
    );

    const at =
        PLUGIN.split("\n").findIndex((text) => text.includes(marker)) + 1;

    expect(result.status).not.toBe(0);
    expect(result.text).toContain(message);
    expect(result.text).toContain(`plugin.mjs(${at},`);
    expect(
        result.text
            .trim()
            .split("\n")
            .filter((text) => text.includes("error TS"))
    ).toHaveLength(1);
});
