// `haumea tools`: every tool the agents could call with its tier under the Policy, its description and its
// arguments, so a person can write a tool rule, an `args` rule and a `call` line without guessing.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { OFFLINE_NOTICE } from "../../src/dev/offline.ts";
import { home, started } from "./home.ts";

const SERVER = fileURLToPath(
    new URL(
        "../../../../packages/core/test/support/mcp-server.mjs",
        import.meta.url
    )
);

const PAGER = `export default (haumea) => haumea.plugin({
    name: "pager",
    tools: [haumea.tool({
        name: "pager_page",
        description: "Page the person on call.\\nIt sends one message.",
        parameters: haumea.Schema.Struct({
            who: haumea.Schema.String.annotate({ description: "The rota to page." }),
            level: haumea.Schema.Literals(["low", "high"]),
            note: haumea.Schema.optionalKey(haumea.Schema.String),
        }),
        run: () => haumea.Effect.sync(() => "paged"),
    })],
});`;

const withTools = async () => {
    const at = await started();

    mkdirSync(join(at.directory, "plugins"), { recursive: true });
    writeFileSync(join(at.directory, "plugins", "pager.mjs"), PAGER);
    await at.run("mcp", "add", "builds", "--", process.execPath, SERVER);
    await at.run("policy", "tool", "builds_e*", "read");
    at.edit((config) => ({
        ...config,
        policy: {
            ...Schema.decodeUnknownSync(
                Schema.Record(Schema.String, Schema.Json)
            )(config["policy"]),
            tools: [
                { tool: "pager_page", tier: "deny", args: { level: "high" } },
                { tool: "pager_*", tier: "confirm" },
                { tool: "builds_e*", tier: "read" },
            ],
        },
    }));
    at.clear();

    return at;
};

describe("haumea tools", () => {
    it("lists the tools of the tool servers and the plugins, each with its tier, first description line and arguments", async () => {
        const at = await withTools();

        expect(await at.run("tools")).toBe(0);

        const text = at.said();

        expect(text).toContain(
            'pager_page   deny when its arguments fit {"level":"high"} (rule 1), else confirm (rule 2)\n    Page the person on call.\n    who     text, required\n    level   one of "low", "high", required\n    note    text, optional'
        );
        expect(text).toContain(
            "builds_echo   read (rule 3)\n    Answers the text.\n    text   text, optional"
        );
        expect(text).toContain(
            "builds_fail   no rule: cannot be called\n    Answers a tool error.\n    it takes no argument"
        );
        expect(text).toContain(
            "5 tools, 1 with no rule: haumea policy tool <pattern> <read | auto | confirm | deny>. One in full, with a line to try it: haumea tools <name>"
        );
    });

    it("needs no model: it lists the tools of a new home before the model's secrets are set", async () => {
        const at = home();

        await at.run("init");
        mkdirSync(join(at.directory, "plugins"), { recursive: true });
        writeFileSync(join(at.directory, "plugins", "pager.mjs"), PAGER);
        at.clear();

        expect(await at.run("tools")).toBe(0);
        expect(at.said()).toContain("pager_page   no rule: cannot be called");
        expect(at.said()).not.toContain("LITELLM");
    });

    it("lists only the tools a pattern names", async () => {
        const at = await withTools();

        expect(await at.run("tools", "builds_e*")).toBe(0);
        expect(at.said()).toContain("builds_echo");
        expect(at.said()).toContain("builds_env");
        expect(at.said()).not.toContain("pager_page");
        expect(at.said()).toContain("3 tools.");
    });

    it("shows one tool in full, with a line to type in `ask --offline` that fits its arguments", async () => {
        const at = await withTools();

        expect(await at.run("tools", "pager_page")).toBe(0);
        expect(at.said()).toBe(
            [
                "pager_page (plugin pager)",
                'Policy: deny when its arguments fit {"level":"high"} (rule 1), else confirm (rule 2)',
                "",
                "Page the person on call.\nIt sends one message.",
                "",
                "Arguments:",
                "    who     text, required   The rota to page.",
                '    level   one of "low", "high", required',
                "    note    text, optional",
                "",
                "Try it with no model: haumea ask --offline, then type",
                '  call pager_page {"who":"text","level":"low"}',
            ].join("\n")
        );
    });

    it("says how to let haumea call a tool that no rule names", async () => {
        const at = await withTools();

        expect(await at.run("tools", "builds_fail")).toBe(0);
        expect(at.said()).toContain(
            "Policy: no rule: cannot be called\n  Let haumea call it: haumea policy tool builds_fail <read | auto | confirm | deny>"
        );
    });

    it("prints the same as JSON for a script", async () => {
        const at = await withTools();

        expect(await at.run("tools", "pager_*", "--json")).toBe(0);
        expect(JSON.parse(at.said())).toEqual({
            notConnected: [],
            tools: [
                {
                    name: "pager_page",
                    from: "plugin pager",
                    tier: "deny",
                    policy: 'deny when its arguments fit {"level":"high"} (rule 1), else confirm (rule 2)',
                    description:
                        "Page the person on call.\nIt sends one message.",
                    arguments: [
                        {
                            name: "who",
                            type: "text",
                            required: true,
                            description: "The rota to page.",
                        },
                        {
                            name: "level",
                            type: "text",
                            required: true,
                            values: ["low", "high"],
                        },
                        { name: "note", type: "text", required: false },
                    ],
                    example: 'call pager_page {"who":"text","level":"low"}',
                },
            ],
        });
    });

    it("suggests the tool a mistyped name is near to, and names a tool server that did not connect", async () => {
        const at = await withTools();

        expect(await at.run("tools", "pager_pag")).toBe(1);
        expect(at.said()).toContain(
            "No tool pager_pag. Did you mean `haumea tools pager_page`? The tools: pager_page, builds_echo"
        );
        at.clear();
        await at.run(
            "mcp",
            "add",
            "gone",
            "--",
            process.execPath,
            "/no/such/server.mjs"
        );
        at.clear();
        expect(await at.run("tools")).toBe(0);
        expect(at.said()).toMatch(
            /! The tool server gone did not connect, so its tools are not listed: .+/
        );
    }, 60_000);

    it("is named where a person needs the arguments: in `ask --offline`, in doctor's line and in the help", async () => {
        const at = await withTools();

        expect(OFFLINE_NOTICE).toContain(
            "`haumea tools` shows each tool's arguments, and `haumea tools <name>` a line to type here."
        );
        expect(await at.run("doctor", "--offline")).toBe(0);
        expect(at.said()).toContain(
            "no tool rule names 1 of 5 tools, so haumea cannot call them: builds_fail. `haumea tools` shows each with its arguments; `haumea policy tool <pattern> <tier>` lets haumea call some."
        );
        at.clear();
        expect(await at.run("tools", "--help")).toBe(0);
        expect(at.said()).toContain("haumea tools [pattern] [--json]");
    });
});

/** A tool server on stdio whose tools have every kind of argument a JSON Schema names. */
const JOBS = `import { createInterface } from "node:readline";
const tools = [
    {
        name: "make",
        description: "",
        inputSchema: {
            type: "object",
            required: ["count", "dry", "labels", "options", "until", "mode", "retries", "weight"],
            properties: {
                count: { type: "integer" },
                dry: { type: "boolean" },
                labels: { type: "array" },
                options: { type: "object" },
                until: { type: ["string", "null"] },
                mode: { const: "safe" },
                retries: { type: "integer", default: 2 },
                weight: { type: "number" },
                anything: {},
                when: { type: "date", description: "The day.\\nIn UTC." },
            },
        },
    },
    {
        name: "status",
        description: "Says how a job goes.",
        inputSchema: {
            type: "object",
            properties: { verbose: { type: "boolean", default: false }, job: { type: "string" } },
        },
    },
    { name: "ping", description: "Answers.", inputSchema: { type: "object" } },
];
const answer = (id, result) =>
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
    const message = JSON.parse(line);
    if (message.id === undefined) return;
    if (message.method === "initialize")
        answer(message.id, {
            protocolVersion: message.params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "jobs", version: "1.0.0" },
        });
    else if (message.method === "tools/list") answer(message.id, { tools });
    else answer(message.id, {});
});
`;

const withJobs = async () => {
    const at = await started();
    const server = join(at.directory, "jobs-server.mjs");

    writeFileSync(server, JOBS);
    await at.run("mcp", "add", "jobs", "--", process.execPath, server);
    at.clear();

    return at;
};

describe("haumea tools, on the arguments of a tool server's tools", () => {
    it("names each argument's type in plain words, and writes a line to try with a value of each needed type", async () => {
        const at = await withJobs();

        expect(await at.run("tools", "jobs_make")).toBe(0);
        expect(at.said()).toBe(
            [
                "jobs_make (tool server jobs)",
                "Policy: no rule: cannot be called",
                "  Let haumea call it: haumea policy tool jobs_make <read | auto | confirm | deny>",
                "",
                "It has no description.",
                "",
                "Arguments:",
                "    count      whole number, required",
                "    dry        true or false, required",
                "    labels     list, required",
                "    options    object, required",
                "    until      text or null, required",
                '    mode       one of "safe", required',
                "    retries    whole number, required",
                "    weight     number, required",
                "    anything   any value, optional",
                "    when       date, optional   The day.",
                "",
                "Try it with no model: haumea ask --offline, then type",
                '  call jobs_make {"count":1,"dry":true,"labels":[],"options":{},"until":"value","mode":"safe","retries":2,"weight":1}',
            ].join("\n")
        );
    });

    it("shows how an argument is written for a tool that needs none, and `{}` for a tool that takes none", async () => {
        const at = await withJobs();

        expect(await at.run("tools", "jobs_status")).toBe(0);
        // The value the schema names as the default.
        expect(at.said()).toContain('  call jobs_status {"verbose":false}');
        at.clear();
        expect(await at.run("tools", "jobs_ping")).toBe(0);
        expect(at.said()).toContain(
            "Arguments:\n    it takes no argument\n\nTry it with no model: haumea ask --offline, then type\n  call jobs_ping {}"
        );
    });

    it("says of a tool whose rules all look at arguments that any other call does not run", async () => {
        const at = await withJobs();

        at.edit((config) => ({
            ...config,
            policy: {
                ...Object(config["policy"]),
                tools: [
                    { tool: "jobs_make", tier: "auto", args: { mode: "safe" } },
                ],
            },
        }));
        expect(await at.run("tools", "jobs_m*")).toBe(0);
        expect(at.said()).toContain(
            'jobs_make   auto when its arguments fit {"mode":"safe"} (rule 1), else no rule: the call does not run\n    count '
        );
        // One tool, and it has a rule: nothing more to say of rules.
        expect(at.said()).toContain(
            "\n1 tool. One in full, with a line to try it: haumea tools <name>"
        );
    });
});

describe("haumea tools, when there is nothing to show", () => {
    it("says how to get a tool when the setup has none", async () => {
        const at = await started();

        expect(await at.run("tools")).toBe(1);
        expect(at.said()).toBe(
            "This setup has no tool. Add a tool server with `haumea mcp add <name> <url>`, or write a plugin with `haumea plugin new <name> --tool`."
        );
        at.clear();
        // For a script the empty list is an answer, not a mistake.
        expect(await at.run("tools", "--json")).toBe(0);
        expect(JSON.parse(at.said())).toEqual({ tools: [], notConnected: [] });
    });

    it("names the tool server that did not connect when that is why there is no tool, also as JSON", async () => {
        const at = await started();

        await at.run(
            "mcp",
            "add",
            "gone",
            "--",
            process.execPath,
            "/no/such/server.mjs"
        );
        at.clear();
        expect(await at.run("tools")).toBe(1);
        expect(at.said()).toMatch(
            /^This setup has no tool\..+\n! The tool server gone did not connect, so its tools are not listed: .+/
        );
        at.clear();
        expect(await at.run("tools", "--json")).toBe(0);
        expect(JSON.parse(at.said())).toEqual({
            tools: [],
            notConnected: [{ name: "gone", problem: expect.any(String) }],
        });
    }, 60_000);

    it("lists the tools when a pattern fits none and no name is near", async () => {
        const at = await withJobs();

        expect(await at.run("tools", "deploy_*")).toBe(1);
        expect(at.said()).toBe(
            "No tool deploy_*. The tools: jobs_make, jobs_status, jobs_ping."
        );
    });

    it("shows how the command is written when it gets two patterns", async () => {
        const at = await withJobs();

        expect(await at.run("tools", "jobs_make", "jobs_ping")).toBe(1);
        expect(at.said()).toContain(
            "`jobs_ping` is one word too many: haumea tools [pattern] [--json]"
        );
    });
});
