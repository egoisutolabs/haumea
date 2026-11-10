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

    if (seconds < 90) return `${seconds} s`;

    if (seconds < 5400) return `${Math.round(seconds / 60)} min`;

    if (seconds < 129_600) return `${Math.round(seconds / 3600)} h`;

    return `${Math.round(seconds / 86_400)} d`;
};

/** A text without its Markdown marks: a line of a list shows words, not asterisks. */
export const plain = (text: string): string =>
    text.replace(/[*_`#>]+/g, "").replace(/\s+/g, " ");
