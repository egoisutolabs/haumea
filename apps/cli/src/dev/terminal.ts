// The terminal of the harness: the person at it, the questions it asks, and the transport that prints haumea's messages.
import { createInterface } from "node:readline/promises";
import { Effect, Layer } from "effect";
import { Approvals } from "@haumea/core/core/approvals.ts";
import type { Trigger } from "@haumea/core/core/models/trigger.ts";
import { Channels, type OutboundMessage } from "@haumea/core/core/ports.ts";

/** The identity of the person at the terminal. The harness adds it to the allowed list. */
export const SOURCE = "terminal";

/** The person at the terminal, as an actor of a Trigger. */
export const PERSON = {
    source: SOURCE,
    id: "dev",
    human: true,
    name: "you",
} as const;

/** The key of the one Thread of the terminal. */
export const THREAD = "teams:dev";

/** The lines of the terminal. The harness closes it on quit. */
export const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
});

/** Done when the input ended (Ctrl-D, or a pipe that ends). A question asked after that gets no answer by itself. */
const ended = new Promise<string>((resolve) => {
    terminal.once("close", () => resolve(""));
});

// The end of the input reads as an empty line, which quits.
export const ask = (question: string) =>
    Effect.tryPromise(() =>
        Promise.race([terminal.question(question), ended])
    ).pipe(Effect.orElseSucceed(() => ""));

/** The transport behind the outbox: print each message. An Approval card becomes a y/n question to the person at the terminal. */
export const TerminalChannels = Layer.effect(
    Channels,
    Effect.gen(function* () {
        const approvals = yield* Approvals;

        const send = (message: OutboundMessage) =>
            Effect.gen(function* () {
                yield* Effect.sync(() =>
                    console.log(
                        `\nhaumea [${message.purpose}]> ${message.text}`
                    )
                );

                if (
                    message.purpose !== "approval" ||
                    message.approvalId === undefined
                )
                    return;

                const approvalId = message.approvalId;
                const answer = yield* ask("approve? (y/n) ");

                const verdict = answer.trim().toLowerCase().startsWith("y")
                    ? "approve"
                    : "deny";

                // The answer goes through the same Approvals as a Teams card click.
                yield* approvals
                    .answer({ approvalId, verdict }, [message.channel])
                    .pipe(Effect.forkDetach);
            });

        return {
            send,
            maxChars: () => undefined,
            listening: () => Effect.succeed(true),
            notes: [`${SOURCE} (the terminal): Thread keys are "${THREAD}".`],
        };
    })
);

/** The Trigger of one line the person typed. */
export const message = (index: number, text: string): Trigger => ({
    id: `dev:${Date.now()}:${index}`,
    source: SOURCE,
    threads: [THREAD],
    actor: PERSON,
    addressed: "direct",
    scope: { row: "direct", observed: false },
    text,
    channels: [{ source: SOURCE, address: "terminal" }],
    at: new Date().toISOString(),
});
