// Owns what every Policy section shares: the draft with its review, a sentence of the API with its names as code,
// and a list of changes with the ones that remove a protection marked.
import { ShieldAlert } from "lucide-react";
import { Code } from "@/components/ui/kbd";
import type { PolicyConfig } from "@/lib/api";
import type { PolicyChange, PolicyReview } from "@/lib/api/policy-review";
import { segmentsOf } from "@/lib/policy";
import { cn } from "@/lib/utils";

/** Carries the Policy draft, the callback that replaces it, and the review of the draft. */
export interface PartProps {
    policy: PolicyConfig;
    change: (next: PolicyConfig) => void;
    review: PolicyReview;
    /** The review is of exactly this draft: what it says of each rule holds for the rule on the page. */
    fresh: boolean;
}

/** A sentence of the API: the text between backticks is a name of the Policy, shown as code. */
export const Sentence = ({ text }: { text: string }) => (
    <>
        {segmentsOf(text).map((segment, index) =>
            segment.code ? (
                <Code key={index}>{segment.text}</Code>
            ) : (
                <span key={index}>{segment.text}</span>
            )
        )}
    </>
);

/** What marks a change that removes a protection, in words. */
export const WIDENS = "Removes a protection";

/**
 * Changes as sentences, one a line. One that removes a protection carries a mark and the words for it; the API
 * lists those first.
 */
export const ChangeList = ({
    changes,
    className,
    "aria-label": label,
}: {
    changes: readonly PolicyChange[];
    className?: string;
    "aria-label"?: string;
}) => (
    <ul aria-label={label} className={cn("space-y-1.5", className)}>
        {changes.map((change) => (
            <li
                key={change.text}
                data-widening={change.widening ? "" : undefined}
                className="flex items-start gap-2 text-sm text-ink"
            >
                {change.widening ? (
                    <ShieldAlert
                        aria-hidden="true"
                        className="mt-0.5 size-3.5 shrink-0 text-signal"
                    />
                ) : (
                    <span
                        aria-hidden="true"
                        className="mt-[7px] ml-[5px] mr-[5px] size-1 shrink-0 rounded-full bg-ink-3"
                    />
                )}
                <span className="min-w-0 break-words">
                    {change.widening && (
                        <span className="mr-1.5 font-medium text-signal">
                            {WIDENS}.
                        </span>
                    )}
                    <Sentence text={change.text} />
                </span>
            </li>
        ))}
    </ul>
);

/** `1 change`, `3 changes`. */
export const count = (many: number, one: string): string =>
    `${many} ${one}${many === 1 ? "" : "s"}`;
