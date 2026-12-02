// Owns the word a person reads for each state that haumea records under a technical name: the kind of a
// Decision, the state of a Report, how a Ticket ended and who ended it, who acts next, the state of an attempt,
// of a message that waits, of an Approval, and the kind of a piece of queued work. One mapping for every view.

/** The families of state words. A state is unique in its family only: `failed` is a Report and an ending. */
export const STATE_WORDS = {
    /** What haumea decided about a message. */
    decision: {
        accept: "accepted",
        attach: "added to a Ticket",
        ignore: "ignored",
        stop: "asked to stop",
        unavailable: "not judged",
    },
    /** A message that is stored and has no Decision yet. */
    judging: {
        evaluating: "being judged",
        queued: "waits to be judged",
    },
    /** What an agent reported about its Ticket. */
    report: {
        progress: "in progress",
        waiting: "waiting",
        ready: "result",
        blocked: "blocked",
        failed: "failed",
        dropped: "not needed",
    },
    /** How a Ticket ended. */
    ended: {
        completed: "completed",
        dropped: "not needed",
        stopped: "stopped",
        revoked: "permission withdrawn",
        failed: "failed",
    },
    /** Who ended a Ticket. */
    endedBy: {
        executor: "the agent",
        person: "a person",
        policy: "the Policy",
    },
    /** Who acts next on a Ticket. */
    waits: {
        person: "Needs a person",
        worker: "Agent works",
        event: "Waits for an event",
        none: "Ended",
    },
    /** The state of one attempt of an agent at a Ticket. */
    attempt: {
        pending: "waits to start",
        running: "running",
        ended: "ended",
    },
    /** What became of a message haumea wanted to send. */
    message: {
        pending: "tries again",
        parked: "paused",
        delivered: "sent",
        abandoned: "given up",
        withdrawn: "withdrawn",
    },
    /** A person's answer to an Approval. */
    approval: {
        pending: "waits for an answer",
        approve: "approved",
        deny: "denied",
        expired: "expired",
    },
    /** What came of one tool call. */
    call: {
        running: "runs now",
        waiting: "waits for approval",
        done: "ran",
        failed: "failed",
        refused: "refused",
        denied: "denied",
        invalid: "arguments did not fit",
        lapsed: "approval lost",
        dropped: "did not run",
        unknown: "unknown outcome",
    },
    /** A piece of queued work, by its kind. */
    effect: {
        reply: "Send a message",
        launch: "Start an agent",
        delivery: "Give an agent its messages",
        halt: "Stop an agent",
        notice: "Tell the orchestrator of a Report",
        poll: "Check a watched item",
        "approval-expiry": "End an Approval that nobody answered",
    },
    /** How a part of the health board is. */
    health: {
        ok: "works",
        degraded: "failing",
        error: "stopped",
    },
    /** The retry state of a piece of queued work. */
    queued: {
        waiting: "waits",
        pending: "tries again",
        parked: "paused",
    },
} as const satisfies Readonly<Record<string, Readonly<Record<string, string>>>>;

/** The name of a family of state words. */
export type StateFamily = keyof typeof STATE_WORDS;

/** The word for `state` in its family. A state without a word shows as it is. */
export const stateWord = (family: StateFamily, state: string): string => {
    const words: Readonly<Record<string, string>> = STATE_WORDS[family];

    return words[state] ?? state;
};

/** The tag of one entry of "What haumea did": the state as a person says it, without the technical verb. */
export const activityWord = (
    kind: "judging" | "decision" | "report" | "ended",
    state: string
): string => {
    if (kind === "judging") return stateWord("judging", state);

    return kind === "ended"
        ? `ended: ${stateWord("ended", state)}`
        : kind === "report"
          ? `report: ${stateWord("report", state)}`
          : stateWord("decision", state);
};

/**
 * Why haumea decided as it did, as a person reads it. The API gives the sentence (`said`): for a refusal of the
 * Policy it says what happened and the command that changes it, where the record holds a code. An answer of an
 * older haumea has no sentence, and shows the record.
 */
export const decisionReason = (decision: {
    reason: string;
    said?: string;
}): string => decision.said ?? decision.reason;

/** How a Ticket ended, with who ended it: "completed by the agent". */
export const endingWord = (outcome: string, by: string | undefined): string =>
    by === undefined
        ? stateWord("ended", outcome)
        : `${stateWord("ended", outcome)} by ${stateWord("endedBy", by)}`;

/**
 * What a Ticket waits for, as haumea records it (`waitingOf` in the core: a few words for an agent), and the
 * sentence a person reads for it. `$1` and `$2` are the parts of the record that the sentence keeps.
 */
export const WAITING_LINES: [RegExp, string][] = [
    [/^start$/, "The agent starts soon."],
    [/^work$/, "The agent works on it."],
    [/^take the new messages$/, "The agent reads the new messages."],
    [/^wait for a new message$/, "It waits for a new message."],
    [/^confirm the result$/, "A person must confirm the result."],
    [/^approve (.+)$/, "A person must approve or deny: $1"],
    [/^answer: (.*)$/, "A person must answer: $1"],
    [
        /^confirmation on (.+) until (.+)$/,
        "It waits for a confirmation on $1 until $2.",
    ],
    [/^watch (.+)$/, "It watches: $1"],
    [/^the close of (.+)$/, "It waits for the close of $1."],
];

/** The sentence for what a Ticket waits for. A record without a sentence shows as it is. */
export const waitingLine = (action: string): string => {
    const found = WAITING_LINES.find(([record]) => record.test(action));

    return found === undefined ? action : action.replace(found[0], found[1]);
};

/**
 * What a Ticket waits for, in a few words, where the whole sentence would repeat a text that stands beside it:
 * a question of the agent is its Report, and an Approval has its own block.
 */
export const waitingShort = (action: string): string => {
    if (action.startsWith("answer: "))
        return "The agent waits for a person's answer to its report.";

    if (action.startsWith("approve "))
        return "A person must approve or deny a tool call.";

    return waitingLine(action);
};

/** The text of an activity entry, with who ended a Ticket in a person's words. */
export const activityText = (text: string): string =>
    text.replace(
        /^Ended by the (executor|person|policy)\.$/,
        (_all, by: string) => `Ended by ${stateWord("endedBy", by)}.`
    );
