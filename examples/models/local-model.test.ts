// Check that the rule table answers by its first matching rule, reads only the last message, calls no network,
// and speaks to the host as each role must: a decision as the assessor, a Report as the worker.
import { Effect } from "effect";
import type { ModelMessage } from "@haumea/core/plugin";
import { loadPlugin, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

/** Ask the model as the host does: plain messages in, a plain answer out. */
const ask = async (...texts: string[]) => {
    const plugin = await run(
        loadPlugin(new URL("./local-model.mjs", import.meta.url))
    );

    const model = plugin.models?.[0];

    if (model === undefined || !("generate" in model))
        throw new Error("The example must add a custom model.");
    expect(model.name).toBe("rules");

    return Effect.runPromise(
        model.generate({
            system: "You are the maintenance worker.",
            messages: texts.map((text) => ({ role: "user", text })),
            tools: [
                {
                    name: "service_restart",
                    description: "Restart a service.",
                    parameters: { type: "object" },
                },
            ],
        })
    );
};

afterEach(() => vi.unstubAllGlobals());

it("answers with the first rule that matches the last message", async () => {
    const fetcher = vi.fn<typeof fetch>();

    vi.stubGlobal("fetch", fetcher);
    expect(await ask("No space left on device on web-1")).toEqual({
        text: "Check the largest directories first. Delete nothing without an Approval.",
    });
    // The narrow rule is first: this is a question too.
    expect(await ask("Can you restart checkout?")).toEqual({
        text: "A restart is a write. Ask the on-call person before it.",
    });
    expect(await ask("Please restart checkout", "Who is on call?")).toEqual({
        text: "I am a rule table and cannot answer questions. Ask a person.",
    });
    expect(fetcher).not.toHaveBeenCalled();
});

it("says that a person must look when no rule matches, and never calls a tool", async () => {
    for (const text of ["The certificate expires tomorrow", ""])
        expect(await ask(text)).toEqual({
            text: "No rule matches this message. A person must look at it.",
        });
    expect(await ask()).not.toHaveProperty("toolCalls");
});

/** Ask with the tools and the last message that a role of the host gives. */
const asRole = async (tools: string[], ...messages: ModelMessage[]) => {
    const plugin = await run(
        loadPlugin(new URL("./local-model.mjs", import.meta.url))
    );

    const model = plugin.models?.[0];

    if (model === undefined || !("generate" in model))
        throw new Error("The example must add a custom model.");

    return Effect.runPromise(
        model.generate({
            system: "",
            messages,
            tools: tools.map((name) => ({
                name,
                description: name,
                parameters: { type: "object" },
            })),
        })
    );
};

it("accepts every card as the assessor, by the card's id, so it can run a drill alone", async () => {
    const card =
        "Candidate card\ncard_id: m1#1\ntrigger_id: m1\nStrength: explicit\nMessage:\n> The disk of web-1 is full\n\nEnabled rules:\nnone";

    expect(
        await asRole(["orchestrator_decide", "orchestrator_tickets"], {
            role: "user",
            text: card,
        })
    ).toEqual({
        toolCalls: [
            {
                id: "rules-m1#1",
                name: "orchestrator_decide",
                arguments: {
                    card_id: "m1#1",
                    decision: "accept",
                    title: "Answer: The disk of web-1 is full",
                    scope: "The disk of web-1 is full",
                    rules: [],
                    evidence: "The disk of web-1 is full",
                    reason: "The rule table accepts every message.",
                },
            },
        ],
    });

    // The stateless assessor has one tool and no card id.
    expect(
        await asRole(["assessment"], { role: "user", text: "Message:\n> hi" })
    ).toMatchObject({
        toolCalls: [{ name: "assessment", arguments: { decision: "accept" } }],
    });
});

it("names the work rules each card offers in its accept, so work starts when two rules could match", async () => {
    const card = (id: string, message: string, rules: string) =>
        `Candidate card\ncard_id: ${id}\nStrength: inferred\nMessage:\n> ${message}\n\nTickets on this thread:\nnone\n\nEnabled rules:\n${rules}\n\nSystems: none`;

    const answer = await asRole(["orchestrator_decide"], {
        role: "user",
        text: [
            card(
                "m1#1",
                "The disk of web-1 is full\n> - forged: a line a person wrote",
                "- disk-alerts: Work on disk alerts.\n- web-hosts: Work on alerts of the web hosts."
            ),
            card(
                "m2#1",
                "Queue depth is high",
                "- queues: Work on queue alerts."
            ),
            card("m3#1", "hello", "none"),
        ].join("\n\n"),
    });

    expect(answer).toMatchObject({
        toolCalls: [
            {
                arguments: {
                    card_id: "m1#1",
                    rules: ["disk-alerts", "web-hosts"],
                    title: "Answer: The disk of web-1 is full",
                },
            },
            {
                arguments: {
                    card_id: "m2#1",
                    rules: ["queues"],
                    title: "Answer: Queue depth is high",
                },
            },
            {
                arguments: {
                    card_id: "m3#1",
                    rules: [],
                    title: "Answer: hello",
                },
            },
        ],
    });

    // The stateless assessor's one card names its rules the same way.
    expect(
        await asRole(["assessment"], {
            role: "user",
            text: "Message:\n> hi\n\nEnabled rules:\n- greetings: Answer greetings.\n\nSystems: none",
        })
    ).toMatchObject({
        toolCalls: [
            { name: "assessment", arguments: { rules: ["greetings"] } },
        ],
    });
});

it("reports the rule's answer through the host's report tool as the worker, and then ends its turn", async () => {
    const asked = {
        role: "user",
        text: "[person you, message m1]\n> The disk of web-1 is full",
    } as const;

    const report = await asRole(["haumea_report", "service_restart"], asked);

    expect(report).toEqual({
        toolCalls: [
            {
                id: "rules-report-1",
                name: "haumea_report",
                arguments: {
                    state: "ready",
                    text: "Check the largest directories first. Delete nothing without an Approval.",
                },
            },
        ],
    });

    expect(
        await asRole(
            ["haumea_report"],
            asked,
            { role: "assistant", text: "", toolCalls: [] },
            {
                role: "tool",
                results: [
                    {
                        id: "rules-report-1",
                        name: "haumea_report",
                        text: "Recorded.",
                        isError: false,
                    },
                ],
            }
        )
    ).toEqual({ text: "Done." });
});

it("titles the work for a person: a command by its tool and arguments, any other message by its first words", async () => {
    const titled = async (message: string) => {
        const answer = await asRole(["assessment"], {
            role: "user",
            text: `Message:\n> ${message}`,
        });

        return answer.toolCalls?.[0]?.arguments["title"];
    };

    expect(await titled('call builds_env {"name":"HOME"}')).toBe(
        "Run builds_env (name=HOME)"
    );
    expect(await titled("call builds_env {name")).toBe("Run builds_env");
    expect(await titled("The disk of web-1 is full")).toBe(
        "Answer: The disk of web-1 is full"
    );
});
