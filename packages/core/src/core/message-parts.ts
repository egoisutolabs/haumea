// A message that is longer than its Source accepts goes out as several messages. A Source refuses an over-long
// message whole (HTTP 4xx), and a refused message parks: the person who asked would see nothing.

/** Room kept in each part for its `(part 2 of 3)` line and a code fence that is closed and opened again. */
const RESERVE = 40;

const FENCE = "```";

/** The last place in `text`, before `max`, where a cut reads well: a paragraph, then a line, then a word. */
const cutAt = (text: string, max: number): number => {
    for (const mark of ["\n\n", "\n", " "]) {
        const at = text.lastIndexOf(mark, max);

        // A cut in the first half would make many small parts: the next kind of break is tried.
        if (at >= max / 2) return at;
    }

    return max;
};

const insideFence = (text: string): boolean =>
    (text.split(FENCE).length - 1) % 2 === 1;

/**
 * Cut `text` into parts of at most `max` characters, each marked `(part n of m)`. A text that fits stays one part,
 * unmarked. A code block that a cut divides is closed in one part and opened again in the next.
 */
export const messageParts = (
    text: string,
    max: number
): ReadonlyArray<string> => {
    if (text.length <= max) return [text];

    const room = Math.max(1, max - RESERVE);
    const bodies: Array<string> = [];
    let rest = text;
    let reopen = false;

    while (rest.length > 0) {
        const head = reopen ? `${FENCE}\n` : "";
        const fits = rest.length + head.length <= room;
        const at = fits ? rest.length : cutAt(rest, room - head.length);
        const body = head + rest.slice(0, at).trimEnd();

        reopen = insideFence(body);
        bodies.push(reopen ? `${body}\n${FENCE}` : body);
        rest = rest.slice(at).trimStart();
    }

    return bodies.map(
        (body, index) => `${body}\n\n(part ${index + 1} of ${bodies.length})`
    );
};

/** The id of part `index` of the message `id`. The first part keeps the id, so a repeated send is still one send. */
export const partId = (id: string, index: number): string =>
    index === 0 ? id : `${id}:part:${index + 1}`;

/** The id of the part before the part `id`, or nothing when `id` is a first part or a message that was not cut. */
export const previousPartId = (id: string): string | undefined => {
    const found = /^(.*):part:(\d+)$/.exec(id);

    if (found === null) return undefined;

    const [, base = "", number = ""] = found;

    return partId(base, Number(number) - 2);
};
