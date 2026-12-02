// Owns how a list shows which part of a name the search matched: the matched letters are marked, and the name
// stays whole, with its case and its underscores. The matching is ui-sdk's (`@ui-sdk/core/text-match`).
import { matchRanges, matchSegments } from "@ui-sdk/core/text-match";

/** `text` with the first place the search words stand in marked. Without words, the text as it is. */
export const Marked = ({ text, words }: { text: string; words: string }) => {
    const query = words.trim();

    if (query === "") return <>{text}</>;

    return (
        <>
            {matchSegments(text, matchRanges(text, query, "contains")).map(
                (segment, index) =>
                    segment.match ? (
                        <mark
                            key={index}
                            className="rounded-[2px] bg-signal-soft text-ink"
                        >
                            {segment.text}
                        </mark>
                    ) : (
                        segment.text
                    )
            )}
        </>
    );
};
