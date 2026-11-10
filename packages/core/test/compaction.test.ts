// Tests of compaction: where it cuts a history, and how it renders messages for the summary.
import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { LanguageModel, Prompt } from "effect/ai";
import {
    compactByTokens,
    cutByTokens,
    cutIndex,
    renderMessage,
    SUMMARY_HEADER,
} from "../src/agent/compaction.ts";
import { estimateTokens, userMessage } from "../src/agent/loop.ts";

const call = Prompt.makeMessage("assistant", {
    content: [
        Prompt.makePart("tool-call", {
            id: "c1",
            name: "orchestrator_tickets",
            params: {},
            providerExecuted: false,
        }),
    ],
});

const result = Prompt.makeMessage("tool", {
    content: [
        Prompt.makePart("tool-result", {
            id: "c1",
            name: "orchestrator_tickets",
            isFailure: false,
            result: "No Tickets yet.",
            providerExecuted: false,
        }),
    ],
});

describe("compaction", () => {
    it("does not cut a history that is short enough", () => {
        expect(
            cutIndex([userMessage("a"), userMessage("b")], {
                maxMessages: 5,
                keepMessages: 1,
            })
        ).toBeUndefined();
    });

    it("cuts at a user message, so a tool call keeps its result", () => {
        const history = [
            userMessage("a"),
            call,
            result,
            userMessage("b"),
            call,
            result,
        ];

        // keepMessages 2 would start at the tool call; the cut moves on to no user message, so nothing is cut.
        expect(
            cutIndex(history, { maxMessages: 3, keepMessages: 2 })
        ).toBeUndefined();
        // keepMessages 3 starts at the user message "b".
        expect(cutIndex(history, { maxMessages: 3, keepMessages: 3 })).toBe(3);
    });

    it("renders tool calls and results as text", () => {
        expect(renderMessage(call)).toBe(
            "assistant: [call orchestrator_tickets {}]"
        );
        expect(renderMessage(result)).toContain("No Tickets yet.");
    });
});

/** A tool round whose result is about `tokens` tokens long. */
const round = (id: string, tokens: number): ReadonlyArray<Prompt.Message> => [
    Prompt.makeMessage("assistant", {
        content: [
            Prompt.makePart("tool-call", {
                id,
                name: "datadog_search_logs",
                params: {},
                providerExecuted: false,
            }),
        ],
    }),
    Prompt.makeMessage("tool", {
        content: [
            Prompt.makePart("tool-result", {
                id,
                name: "datadog_search_logs",
                isFailure: false,
                result: "x".repeat(tokens * 4),
                providerExecuted: false,
            }),
        ],
    }),
];

// One run: the person's message, then five tool rounds of about 1000 tokens each.
const work = [
    userMessage("why does checkout return 500?"),
    ...["c1", "c2", "c3", "c4", "c5"].flatMap((id) => round(id, 1000)),
];

/** A summary model that answers with the size of what it was given, and whether it holds `needle`. */
const reader = (needle: string) =>
    LanguageModel.make({
        generateText: (options) =>
            Effect.succeed([
                {
                    type: "text",
                    text: JSON.stringify(options.prompt).includes(needle)
                        ? "read it"
                        : "did not read it",
                },
            ]),
        streamText: () => {
            throw new Error("not used");
        },
    });

const summarizer = LanguageModel.make({
    generateText: () =>
        Effect.succeed([{ type: "text", text: "Goal: find the 500s." }]),
    streamText: () => {
        throw new Error("not used");
    },
});

describe("compaction of a working agent's history", () => {
    it("cuts inside a run at an assistant message, so each kept call has its result", () => {
        const cut = cutByTokens(work, 2000) ?? 0;

        expect(work[cut]?.role).toBe("assistant");
        expect(cut).toBeGreaterThan(1);
        // At least the newest 2000 tokens stay, in whole rounds: two of the five, not three.
        const kept = estimateTokens(work.slice(cut));

        expect(kept).toBeGreaterThanOrEqual(2000);
        expect(kept).toBeLessThan(3000);
    });

    it("finds no cut when the newest part is the whole history", () => {
        expect(cutByTokens(work, 1_000_000)).toBeUndefined();
    });

    it.effect("leaves a history under the limit as it is", () =>
        Effect.gen(function* () {
            const model = yield* summarizer;

            expect(
                yield* compactByTokens(work, 5000, {
                    compactAtTokens: 120_000,
                    keepTokens: 2000,
                }).pipe(
                    Effect.provideService(LanguageModel.LanguageModel, model)
                )
            ).toBeUndefined();
        })
    );

    it.effect(
        "replaces the older part of a long history with a summary, and keeps the newest rounds whole",
        () =>
            Effect.gen(function* () {
                const model = yield* summarizer;

                const shorter =
                    (yield* compactByTokens(work, 5000, {
                        compactAtTokens: 4000,
                        keepTokens: 2000,
                    }).pipe(
                        Effect.provideService(
                            LanguageModel.LanguageModel,
                            model
                        )
                    )) ?? [];

                expect(JSON.stringify(shorter[0])).toContain(SUMMARY_HEADER);
                expect(JSON.stringify(shorter[0])).toContain(
                    "Goal: find the 500s."
                );
                expect(shorter.length).toBeLessThan(work.length);
                expect(shorter[1]?.role).toBe("assistant");
                expect(shorter.at(-1)).toEqual(work.at(-1));
            })
    );

    it.effect(
        "gives the summary's writer each tool result whole: a fact in the middle of a long result is not lost",
        () =>
            Effect.gen(function* () {
                const logs = `${"INFO request ok\\n".repeat(200)}ERROR pool exhausted\\n${"INFO request ok\\n".repeat(200)}`;

                const history = [
                    userMessage("why does checkout return 500?"),
                    Prompt.makeMessage("assistant", {
                        content: [
                            Prompt.makePart("tool-call", {
                                id: "c1",
                                name: "datadog_search_logs",
                                params: {},
                                providerExecuted: false,
                            }),
                        ],
                    }),
                    Prompt.makeMessage("tool", {
                        content: [
                            Prompt.makePart("tool-result", {
                                id: "c1",
                                name: "datadog_search_logs",
                                isFailure: false,
                                result: logs,
                                providerExecuted: false,
                            }),
                        ],
                    }),
                    ...round("c2", 1000),
                ];

                const shorter =
                    (yield* compactByTokens(history, 5000, {
                        compactAtTokens: 1000,
                        keepTokens: 500,
                    }).pipe(
                        Effect.provideService(
                            LanguageModel.LanguageModel,
                            yield* reader("pool exhausted")
                        )
                    )) ?? [];

                expect(JSON.stringify(shorter[0])).toContain("read it");
                expect(JSON.stringify(shorter[0])).not.toContain("did not");
            })
    );
});
