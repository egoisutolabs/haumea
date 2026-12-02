// How the command reads what a person gives it: a line typed at a terminal, shown or hidden, and a value piped in.
// A pipe is read to its end, so a value needs no line end. Input that ends before an answer is an empty answer.
import { createInterface } from "node:readline/promises";
import { Writable, type Readable } from "node:stream";

/** Where the answers come from and where the questions go. `terminal` says that a person types there. */
export interface Streams {
    readonly input: Readable;
    readonly output: Writable;
    readonly terminal: boolean;
}

/** Everything a pipe holds, up to its end. */
const piped = async (input: Readable): Promise<string> => {
    const chunks: Array<string> = [];

    for await (const chunk of input) chunks.push(String(chunk));

    return chunks.join("");
};

/** One typed line. Input that ends first (Ctrl-D) answers the empty text: a question never waits for ever. */
const typed = async (
    question: string,
    { input, output }: Streams,
    hidden: boolean
): Promise<string> => {
    const lines = createInterface({
        input,
        output: hidden
            ? new Writable({ write: (_chunk, _encoding, done) => done() })
            : output,
        terminal: hidden,
    });

    // A hidden answer has no echo, so the question goes straight to the terminal. A shown one is the reader's
    // prompt: it stays when the person corrects the line.
    if (hidden) output.write(question);
    else {
        lines.setPrompt(question);
        lines.prompt();
    }

    try {
        // The first of the two answers: a whole line, or the end of the input.
        return await new Promise<string>((resolve) => {
            lines.once("line", resolve);
            lines.once("close", () => resolve(""));
        });
    } finally {
        lines.close();

        if (hidden) output.write("\n");
    }
};

/**
 * Read a secret. At a terminal it is one line, and the typed text is not shown. From a pipe it is the whole
 * input without its last line end, so `printf value | haumea secret set NAME` and `echo value | ...` both work.
 */
export const secretReader =
    (streams: Streams) =>
    async (question: string): Promise<string> => {
        if (streams.terminal) return typed(question, streams, true);

        return (await piped(streams.input)).replace(/\r?\n$/, "");
    };

/** Read one line that is shown as the person types it. */
export const lineReader =
    (streams: Streams) =>
    (question: string): Promise<string> =>
        typed(question, streams, false);
