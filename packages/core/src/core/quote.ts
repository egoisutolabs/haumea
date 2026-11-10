// What a sender wrote, as it goes into a model's prompt. The host writes the header of each message (who sent it,
// its id); the sender writes only the body. A body could copy the form of a header and so pose as another person,
// so every line of a body is marked as a quote, and a name is one plain line with no bracket.

/** A body with each line marked `> `: no line of it can be read as a header the host wrote. */
export const quoted = (text: string): string =>
    text
        .split(/\r\n|\r|\n/)
        .map((line) => `> ${line}`)
        .join("\n");

/** A sender's name or id for a header: one line, with no bracket or comma that could end or split the header. */
export const label = (name: string): string =>
    name
        .replace(/[\r\n[\],]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 80);
