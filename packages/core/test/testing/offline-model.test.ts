// The offline rule model stands in for both model roles: it accepts every card, and as the worker it makes the one
// call a person names and reports its result. The real host still decides what runs.
import { Effect, Layer } from "effect";
import { expect, it } from "vitest";
import { MemoryJournal } from "../../src/agent/journal.ts";
import { Llm } from "../../src/llm.ts";
import { ModelUsage } from "../../src/llm/usage.ts";
import type { ModelRequest, ModelResponse } from "../../src/plugins/models.ts";
import { offlineTitle } from "../../src/plugins/testing/offline-model.ts";
import { offlineModel } from "../../src/testing.ts";

const tool = (name: string) => ({
    name,
    description: name,
    parameters: { type: "object" },
});

const ask = (
    messages: ModelRequest["messages"],
    tools: ReadonlyArray<string>
): Promise<ModelResponse> =>
    Effect.runPromise(
        offlineModel.generate({
            system: "",
            messages,
            tools: tools.map(tool),
        })
    );

const WORKER = ["rota_on_call", "haumea_report", "haumea_skill"];

const person = (text: string) =>
    ({
        role: "user",
        text: `[person you, message m1]\n${text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n")}`,
    }) as const;

it("accepts every card of the orchestrator by its card id, with the person's words as the scope", async () => {
    const card =
        "Candidate card\ncard_id: m1#1\ntrigger_id: m1\nStrength: explicit\nMessage:\n> call rota_on_call {}\n\nTickets on this thread:\nnone";

    const answer = await ask(
        [{ role: "user", text: card }],
        ["orchestrator_decide", "orchestrator_tickets"]
    );

    expect(answer.toolCalls).toEqual([
        {
            id: "offline-decide-m1#1",
            name: "orchestrator_decide",
            arguments: expect.objectContaining({
                card_id: "m1#1",
                decision: "accept",
                title: "Run rota_on_call",
                scope: "call rota_on_call {}",
            }),
        },
    ]);

    // After the decision is recorded it ends its turn, and a notice asks for nothing.
    expect(
        await ask(
            [
                { role: "user", text: card },
                { role: "assistant", text: "", toolCalls: [] },
                {
                    role: "tool",
                    results: [
                        {
                            id: "offline-decide-m1#1",
                            name: "orchestrator_decide",
                            text: "Recorded.",
                            isError: false,
                        },
                    ],
                },
            ],
            ["orchestrator_decide"]
        )
    ).toEqual({ text: "Decided." });
    expect(
        await ask(
            [{ role: "user", text: "Ticket k-1 ended: completed." }],
            ["orchestrator_decide"]
        )
    ).toEqual({ text: "Noted." });
});

it("decides a card again when the host reminds it, and answers the stateless assessor's one tool", async () => {
    const reminded = await ask(
        [
            {
                role: "user",
                text: "You did not decide these cards: m1#1, m2#1. Call orchestrator_decide for each of them now.",
            },
        ],
        ["orchestrator_decide"]
    );

    expect(
        reminded.toolCalls?.map((call) => call.arguments["card_id"])
    ).toEqual(["m1#1", "m2#1"]);

    const stateless = await ask(
        [{ role: "user", text: "Strength: explicit\nMessage:\n> hello" }],
        ["assessment"]
    );

    expect(stateless.toolCalls?.[0]).toMatchObject({
        name: "assessment",
        arguments: { decision: "accept", title: "Answer: hello" },
    });
});

it("makes the one call a person names with `call <tool> {json}`", async () => {
    expect(
        await ask([person('call rota_on_call {"team": "payments"}')], WORKER)
    ).toEqual({
        toolCalls: [
            {
                id: "offline-ticket-call-1",
                name: "rota_on_call",
                arguments: { team: "payments" },
            },
        ],
    });
    // No arguments is an empty object.
    expect(
        (await ask([person("call rota_on_call")], WORKER)).toolCalls?.[0]
            ?.arguments
    ).toEqual({});
});

const result = (text: string, isError = false) =>
    [
        person("call rota_on_call {}"),
        { role: "assistant", text: "", toolCalls: [] },
        {
            role: "tool",
            results: [
                {
                    id: "offline-ticket-call-1",
                    name: "rota_on_call",
                    text: `[call offline-ticket-call-1]\n${text}`,
                    isError,
                },
            ],
        },
    ] as const;

it("reports the result of its call as ready, with the call as evidence and its first line as the quote", async () => {
    const answer = await ask(result("payments: Alice\nbackup: Bob"), WORKER);

    expect(answer.toolCalls).toEqual([
        {
            id: "offline-ticket-report-3",
            name: "haumea_report",
            arguments: {
                state: "ready",
                text: "rota_on_call answered [1]:\npayments: Alice\nbackup: Bob",
                evidence: [
                    {
                        call_id: "offline-ticket-call-1",
                        claim: "The answer of rota_on_call.",
                        quote: "payments: Alice",
                    },
                ],
            },
        },
    ]);
});

it("reports blocked, with the reason, when the call was refused or failed, or answered nothing to quote", async () => {
    const refused = await ask(
        result("The Policy has no rule for rota_on_call.", true),
        WORKER
    );

    expect(refused.toolCalls?.[0]?.arguments).toEqual({
        state: "blocked",
        text: "rota_on_call did not run, or it failed: The Policy has no rule for rota_on_call.",
    });

    const empty = await ask(result(""), WORKER);

    expect(empty.toolCalls?.[0]?.arguments).toMatchObject({
        state: "blocked",
    });
});

it("answers any other text, an unknown tool and arguments that are no JSON object with its syntax and the tools", async () => {
    const help =
        'This is the offline rule model: no real model reads your message. Type: call <tool> {"argument": "value"}. Tools here: rota_on_call.';

    for (const [text, problem] of [
        ["who is on call?", ""],
        ["call pager_send {}", "There is no tool pager_send. "],
        [
            "call rota_on_call team=payments",
            "The arguments of rota_on_call must be one JSON object. ",
        ],
        [
            "call rota_on_call [1]",
            "The arguments of rota_on_call must be one JSON object. ",
        ],
    ] as const)
        expect(
            (await ask([person(text)], WORKER)).toolCalls?.[0]
        ).toMatchObject({
            name: "haumea_report",
            arguments: { state: "ready", text: `${problem}${help}` },
        });
});

it("says a refused Report again as blocked, with the host's reason", async () => {
    const answer = await ask(
        [
            person("hello"),
            { role: "assistant", text: "", toolCalls: [] },
            {
                role: "tool",
                results: [
                    {
                        id: "offline-ticket-report-1",
                        name: "haumea_report",
                        text: "[call offline-ticket-report-1]\nA ready Report needs evidence.",
                        isError: true,
                    },
                ],
            },
        ],
        WORKER
    );

    expect(answer.toolCalls?.[0]?.arguments).toEqual({
        state: "blocked",
        text: "The host refused the offline model's Report: A ready Report needs evidence.",
    });
});

it("serves both roles of the host's model service without an endpoint or a key", async () => {
    const llm = await Effect.runPromise(
        Effect.gen(function* () {
            return yield* Llm;
        }).pipe(
            Effect.provide(
                Llm.endpoints({
                    worker: offlineModel,
                    assessor: offlineModel,
                }).pipe(
                    Layer.provide(ModelUsage.layer),
                    Layer.provide(MemoryJournal)
                )
            )
        )
    );

    expect(llm.worker).toBeDefined();
    expect(llm.assessor).toBeDefined();
});

it("titles the work for a person: the tool and its arguments for a call, the first words for any other text", () => {
    expect(offlineTitle('call builds_env {"name":"HOME"}')).toBe(
        "Run builds_env (name=HOME)"
    );
    expect(offlineTitle('call scale {"service":"web","replicas":3}')).toBe(
        "Run scale (service=web, replicas=3)"
    );
    // Arguments that are no JSON object are left out: the worker half says what is wrong with them.
    expect(offlineTitle("call builds_env {name")).toBe("Run builds_env");
    expect(offlineTitle("call builds_list")).toBe("Run builds_list");
    expect(offlineTitle("is checkout ok?\nsecond line")).toBe(
        "Answer: is checkout ok?"
    );
    expect(offlineTitle("")).toBe("Offline request");

    const long = offlineTitle(`call note {"text":"${"word ".repeat(40)}"}`);

    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("…")).toBe(true);
    expect(long).not.toContain("{");
});
