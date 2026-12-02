/** "12 s ago", "4 min ago": how long ago a time was, short enough for a table. */
export const ago = (at: string | number | undefined): string => {
    if (at === undefined || at === "" || at === 0) return "";

    const seconds = Math.max(
        0,
        Math.round((Date.now() - new Date(at).getTime()) / 1000)
    );

    if (seconds < 5) return "just now";

    if (seconds < 90) return `${seconds} s ago`;

    if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;

    if (seconds < 129_600) return `${Math.round(seconds / 3600)} h ago`;

    return `${Math.round(seconds / 86_400)} d ago`;
};

/** The time of day of a message. */
export const clock = (at: number): string =>
    at === 0
        ? ""
        : new Date(at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
          });

/** How long something has run, such as a tool call: "8 s", "2 min". */
export const elapsed = (since: number): string => {
    const seconds = Math.max(0, Math.round((Date.now() - since) / 1000));

    return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
};

/** A count short enough for a tile: "950", "12.4k", "3.1M". */
export const compact = (value: number): string => {
    if (value < 1000) return String(value);

    if (value < 1_000_000)
        return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;

    return `${(value / 1_000_000).toFixed(1)}M`;
};

/** How long a span of time is, in words: "40 s", "12 min", "3 h", "2 d". */
export const span = (milliseconds: number): string => {
    const seconds = Math.max(0, Math.round(milliseconds / 1000));

    if (seconds < 1 && milliseconds > 0)
        return `${Math.max(1, Math.round(milliseconds))} ms`;

    if (seconds < 90) return `${seconds} s`;

    if (seconds < 5400) return `${Math.round(seconds / 60)} min`;

    if (seconds < 129_600) return `${Math.round(seconds / 3600)} h`;

    return `${Math.round(seconds / 86_400)} d`;
};

/**
 * A text on one line: its line breaks and runs of spaces become one space. Nothing else changes: `#412`, `<id>`,
 * `a > b` and `*` are what the writer wrote, and a person may have to type them.
 */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ");

/** A piece of a line: words, or code. */
export interface Piece {
    code: boolean;
    text: string;
}

/**
 * One line in pieces: what stands between a pair of backticks is code and loses the backticks, a tool's name is
 * code, and every other character is shown as written. A backtick without its pair is a character.
 */
export const linePieces = (text: string): Piece[] =>
    oneLine(text)
        .split(/(`[^`]+`)/)
        .flatMap((piece, index): Piece[] =>
            index % 2 === 1
                ? [{ code: true, text: piece.slice(1, -1) }]
                : namesIn(piece)
        )
        .filter((piece) => piece.text !== "");

/** A name with an underscore, such as a tool's: `builds_echo`, `on_call_lookup`. */
const NAME = /[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+/g;

/**
 * A text in pieces: the tool names in it, and the words between them. A page shows each name as code, so
 * nothing reads its underscores as emphasis.
 */
export const namesIn = (text: string): { code: boolean; text: string }[] => {
    const pieces: { code: boolean; text: string }[] = [];
    let from = 0;

    for (const found of text.matchAll(NAME)) {
        if (found.index > from)
            pieces.push({ code: false, text: text.slice(from, found.index) });

        pieces.push({ code: true, text: found[0] });
        from = found.index + found[0].length;
    }

    if (from < text.length)
        pieces.push({ code: false, text: text.slice(from) });

    return pieces;
};

/**
 * A Markdown text whose tool names are code spans: `builds_echo` stays whole where Markdown would read its
 * underscores as emphasis. A name inside a code span or a fenced block is left as it is.
 */
export const codeNames = (markdown: string): string =>
    markdown
        .split(/(```[\s\S]*?```|`[^`\n]*`)/)
        .map((piece, index) =>
            index % 2 === 1
                ? piece
                : piece.replace(NAME, (name) => `\`${name}\``)
        )
        .join("");

/** The day and time of a moment, for a record: "Dec 1, 14:20". */
export const moment = (at: string | number | undefined): string => {
    if (at === undefined || at === "" || at === 0) return "";

    return new Date(at).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
};
