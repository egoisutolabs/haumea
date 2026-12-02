// The title of a Ticket, as the Engine sets it when an Eval accepts work: the assessor's own title when it gives
// one, and a short line made from the message when the assessor only sent the message back.
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { describe } from "vitest";
import {
    NO_TITLE,
    titleOfMessage,
    workTitle,
} from "../src/core/engine/eval/title.ts";
import { Assessment } from "../src/core/ports.ts";
import { engineHarness } from "./support/harness.ts";

const policy = {
    mode: "auto" as const,
    rules: [],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
    },
    tools: [],
};

const accept = (title: string) =>
    Assessment.Accept({
        title,
        scope: "The work",
        rules: [],
        acknowledgement: "",
        reason: "asked",
    });

/** The title of the Ticket that the Engine opens for one message, with the assessor answering `title`. */
const opened = (id: string, text: string, title: string) =>
    Effect.gen(function* () {
        const h = yield* engineHarness(policy, accept(title));

        yield* h.engine.receive({
            id,
            source: "teams",
            threads: [`teams:${id}`],
            actor: { source: "teams", id: "alice", human: true },
            addressed: "mention",
            scope: { row: "ops", observed: false },
            text,
            channels: [{ source: "teams", address: id }],
            at: "2026-12-01T00:00:00Z",
        });

        return (yield* h.store.ticket(`k-${id}`))?.title;
    });

describe("the title of a Ticket", () => {
    it.effect("is the assessor's title when it gives one of its own", () =>
        Effect.gen(function* () {
            expect(
                yield* opened(
                    "m1",
                    "checkout is throwing 502s since the deploy, can you look?",
                    "Checkout 502s after the deploy"
                )
            ).toBe("Checkout 502s after the deploy");

            // A title a rule model made for a command is one of its own too.
            expect(
                yield* opened(
                    "m2",
                    'call builds_env {"name":"HOME"}',
                    "Run builds_env (name=HOME)"
                )
            ).toBe("Run builds_env (name=HOME)");
        })
    );

    it.effect(
        "is a line made from the message when the assessor only repeats the message",
        () =>
            Effect.gen(function* () {
                // The whole message, as a model with no title of its own sends it: never the raw JSON.
                expect(
                    yield* opened(
                        "m1",
                        'call builds_env {"name":"HOME"}',
                        'call builds_env {"name":"HOME"}'
                    )
                ).toBe("call builds_env");

                // The message cut at a length is no title either: the first sentence is.
                const message =
                    "Checkout is throwing 502s since the deploy. Can you look at the pods and tell me which one is failing?";

                expect(yield* opened("m2", message, message.slice(0, 80))).toBe(
                    "Checkout is throwing 502s since the deploy"
                );
            })
    );
});

describe("a line made from a message", () => {
    it("is its first sentence, of the first line that has words", () => {
        expect(
            titleOfMessage("\n\n  Is checkout ok? I see errors.\nmore")
        ).toBe("Is checkout ok?");
        expect(titleOfMessage("Restart web-1.example.com now")).toBe(
            "Restart web-1.example.com now"
        );
    });

    it("has at most 80 characters, cut at a word", () => {
        const title = titleOfMessage(`please ${"check the queue ".repeat(10)}`);

        expect(title.length).toBeLessThanOrEqual(80);
        expect(title.endsWith("…")).toBe(true);
        expect(title).not.toMatch(/ …$/);
    });

    it("never shows a block of JSON, and says so when the message is nothing else", () => {
        expect(titleOfMessage('deploy [{"service":"web"}] today')).toBe(
            "deploy"
        );
        expect(titleOfMessage('{"alert":"disk","host":"web-1"}')).toBe(
            NO_TITLE
        );
        expect(titleOfMessage("")).toBe(NO_TITLE);
        // Brackets of ordinary writing stay.
        expect(titleOfMessage("Check [web-1] and {maybe} web-2")).toBe(
            "Check [web-1] and {maybe} web-2"
        );
    });

    it("replaces an empty title, and cuts a long one of the assessor", () => {
        expect(workTitle("  ", "Is checkout ok?")).toBe("Is checkout ok?");
        expect(workTitle("x".repeat(200), "hello").length).toBe(80);
    });
});
