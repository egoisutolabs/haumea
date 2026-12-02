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

// Lines can come before a question asks for them: a pipe gives all of them at once. Each waits here for its
// question, so a piped session reads the same lines in the same order as a typed one.
const unread: Array<string> = [];
const asking: Array<(line: string) => void> = [];
let ended = false;

terminal.on("line", (line) => {
    const next = asking.shift();

    if (next === undefined) unread.push(line);
    else next(line);
});

// The end of the input (Ctrl-D, or a pipe that ends) reads as an empty line, which quits.
terminal.once("close", () => {
    ended = true;

    for (const next of asking.splice(0)) next("");
});

/** Ask one question and read the next line. After the input ended, the answer is an empty line. */
export const ask = (question: string) =>
    Effect.promise(
        () =>
            new Promise<string>((resolve) => {
                const line = unread.shift();

                if (line !== undefined) {
                    // A piped line was never typed here: show it after its question, as a typed one shows.
                    process.stdout.write(`${question}${line}\n`);

                    return resolve(line);
                }

                if (ended) return resolve("");

                terminal.setPrompt(question);
                terminal.prompt();
                asking.push((answer) => {
                    // A terminal echoes what a person types. A pipe does not.
                    if (process.stdin.isTTY !== true)
                        process.stdout.write(`${answer}\n`);

                    resolve(answer);
                });
            })
    );

/**
 * What a person meant at "approve? (y/n)": `y`, `yes` or `approve`, and `n`, `no` or `deny`. Nothing for any
 * other word: a call is neither run nor denied on a word that says neither.
 */
export const verdictOf = (answer: string): "approve" | "deny" | undefined => {
    const word = answer.trim().toLowerCase();

    if (["y", "yes", "approve", "approved"].includes(word)) return "approve";

    return ["n", "no", "deny", "denied"].includes(word) ? "deny" : undefined;
};

/** Ask until the answer is a yes or a no. The end of the input (an empty line) is a no: nobody is there. */
const askVerdict: Effect.Effect<"approve" | "deny"> = Effect.gen(function* () {
    const answer = yield* ask("approve? (y/n) ");

    if (answer.trim() === "") return "deny";

    const verdict = verdictOf(answer);

    if (verdict !== undefined) return verdict;

    yield* Effect.sync(() =>
        console.log(
            `"${answer.trim()}" is neither: type y to run the call, or n to deny it.`
        )
    );

    return yield* askVerdict;
});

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
                const verdict = yield* askVerdict;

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
