// Owns the title of a Ticket that an Eval opens: one short line a person reads in a list of work. The assessor
// proposes a title; a model that has none of its own often sends the message back, and a message can be a command
// with a block of JSON. The rule keeps a real title and makes a line out of anything else.

/** The most characters of a title. */
export const TITLE_LENGTH = 80;

/** What a Ticket is called when neither the assessor nor the message gives any words. */
export const NO_TITLE = "Work without a title";

const oneLine = (text: string): string => text.replaceAll(/\s+/g, " ").trim();

/** Cut at the last whole word that fits, with a mark that the line goes on. */
const fitted = (text: string): string => {
    if (text.length <= TITLE_LENGTH) return text;

    const cut = text.slice(0, TITLE_LENGTH - 1);
    const space = cut.lastIndexOf(" ");

    return `${(space > TITLE_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

/** Where a block of JSON starts in a line: an object or a list, as a program writes it. */
const JSON_START = /[{[]\s*(?:["{[\]}]|$)/;

/** The end of the first sentence: a full stop, a question mark or an exclamation mark before a space. */
const SENTENCE_END = /[.?!](?=\s)/;

/**
 * A short line for a message: its first line that has words, without a block of JSON, up to the end of its first
 * sentence. A message that is only data has no words to show.
 */
export const titleOfMessage = (message: string): string => {
    const line =
        message
            .split("\n")
            .map(oneLine)
            .find((candidate) => candidate !== "") ?? "";

    const json = JSON_START.exec(line);
    const words = (json === null ? line : line.slice(0, json.index)).trim();
    const end = SENTENCE_END.exec(words);

    const sentence = (end === null ? words : words.slice(0, end.index + 1))
        // A title is a name, not a sentence: no full stop at its end. A question keeps its mark.
        .replace(/[.:,;]+$/, "")
        .trim();

    return sentence === "" ? NO_TITLE : fitted(sentence);
};

/** Whether a proposed title only repeats the message, whole or cut, and so says nothing of its own. */
const repeatsMessage = (title: string, message: string): boolean => {
    const given = oneLine(title)
        .replace(/(?:…|\.\.\.)$/, "")
        .toLowerCase();

    return oneLine(message).toLowerCase().startsWith(given);
};

/**
 * The title of the work an Eval accepts. The assessor's title is used when it gives one of its own. An empty one,
 * and one that only repeats the message, is replaced by a line made from the message.
 */
export const workTitle = (assessed: string, message: string): string => {
    const given = oneLine(assessed);

    return given === "" || repeatsMessage(given, message)
        ? titleOfMessage(message)
        : fitted(given);
};
