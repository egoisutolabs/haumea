// Owns the words for why something waits for a person (`WaitKind` of haumea): the word beside the mark, the tone
// of the mark, and the label of each action. The sentence itself is haumea's (`reason.said`): this file never
// writes a second one.
import {
    type WaitAction,
    type WaitKind,
    type WaitReason,
} from "@/lib/api/inbox";
import { type Tone } from "@/lib/words/tones";

/** The word a person reads beside the mark of an entry. */
export const REASON_WORDS: Record<WaitKind, string> = {
    approval: "Asks to run a tool",
    question: "Asks you",
    "confirm-result": "Asks you to confirm",
    "failed-tool": "Failed",
    "failed-run": "Failed",
    "refused-by-policy": "Refused by the Policy",
    "denied-by-person": "Denied",
    "approval-lost": "Approval lost",
    "unknown-outcome": "Unknown outcome",
    "not-judged": "Not judged",
};

/** The tone of an entry: what is wrong is red, what waits too long is the late mark, the rest needs you. */
export const reasonTone = (reason: Pick<WaitReason, "group">): Tone =>
    reason.group === "failed"
        ? "fault"
        : reason.group === "late"
          ? "late"
          : "act";

/** The label of each action a person can take on an entry. */
export const ACTION_WORDS: Record<WaitAction, string> = {
    approve: "Approve",
    deny: "Deny",
    answer: "Answer",
    retry: "Run it again",
    stop: "Stop the work",
    check: "Review the call",
    "open-policy": "Open the tool permissions",
    "judge-again": "Judge again",
    dismiss: "Dismiss",
};

/** How many entries wait, as the status line and the header of the Overview say it: both truths in one line. */
export const inboxSentence = (counts: {
    failed: number;
    decisions: number;
    late: number;
}): string => {
    const failed = counts.failed === 0 ? [] : [`${counts.failed} failed`];

    const decisions =
        counts.decisions === 0
            ? []
            : [
                  `${counts.decisions} need${counts.decisions === 1 ? "s" : ""} your decision${counts.late === 0 ? "" : ` (${counts.late} late)`}`,
              ];

    return failed.length + decisions.length === 0
        ? "Nothing needs you"
        : [...failed, ...decisions].join(" · ");
};
