// Why a piece of work waits for a person, as a typed fact: an Approval, a question of the agent, a result to
// confirm, a tool that failed, a call the Policy refused, a call a person denied, an Approval that a restart lost,
// a call whose outcome nobody knows. Each has the sentence a person reads, since when it waits, and the actions
// that apply. The Overview, Work, the page of the work and Ask show this one fact, so they cannot disagree about
// what failed and what only asks. Nothing here decides or grants anything.
import type { ApprovalRecord, ApprovalRequest } from "../../core/approvals.ts";
import { waitsForPerson } from "../../core/lifecycle/restart.ts";
import {
    currentAssignment,
    isOpen,
    type Ticket,
} from "../../core/models/ticket.ts";
import { waitingOf } from "../../core/stage.ts";
import type { CallStep } from "./steps.ts";

/** Why work waits for a person. `not-judged` is a message's: haumea could not decide what to do with it. */
export type WaitKind =
    | "approval"
    | "question"
    | "confirm-result"
    | "failed-tool"
    | "failed-run"
    | "refused-by-policy"
    | "denied-by-person"
    | "approval-lost"
    | "unknown-outcome"
    | "not-judged";

/**
 * How the inbox ranks an entry: `failed` is something that went wrong and comes first, `late` is a decision that
 * waits longer than `LATE_AFTER`, `decision` is one that waits.
 */
export type WaitGroup = "failed" | "late" | "decision";

/** What a person can do about an entry. The page shows a button for each, in this order. */
export type WaitAction =
    | "approve"
    | "deny"
    | "answer"
    | "retry"
    | "stop"
    | "check"
    | "open-policy"
    | "judge-again"
    | "dismiss";

/** Why one piece of work, or one message, waits for a person. */
export interface WaitReason {
    readonly kind: WaitKind;
    readonly group: WaitGroup;
    /** What happened, as one sentence a person reads. */
    readonly said: string;
    /** What the agent or the tool said itself, whole: an error, a question, a result. */
    readonly detail?: string;
    /** Since when it waits, in epoch milliseconds: for a denied or lost call, since its Approval was asked. */
    readonly since: number;
    /** A decision that waits longer than `LATE_AFTER`. */
    readonly late: boolean;
    readonly actions: ReadonlyArray<WaitAction>;
    /** The tool of the call this is about, and the call. */
    readonly tool?: string;
    readonly callId?: string;
}

/** A decision that waits longer than this is late: ten minutes. */
export const LATE_AFTER = 10 * 60 * 1000;

const KINDS_FAILED: ReadonlySet<WaitKind> = new Set([
    "failed-tool",
    "failed-run",
    "refused-by-policy",
    "approval-lost",
    "unknown-outcome",
    "not-judged",
]);

/** The reason with its group and whether it is late, at `now`. */
export const ranked = (
    reason: Omit<WaitReason, "group" | "late">,
    now: number
): WaitReason => {
    const failed = KINDS_FAILED.has(reason.kind);
    const late = !failed && now - reason.since > LATE_AFTER;

    return {
        ...reason,
        group: failed ? "failed" : late ? "late" : "decision",
        late,
    };
};

const time = (at: string | undefined): number => {
    const parsed = Date.parse(at ?? "");

    return Number.isNaN(parsed) ? 0 : parsed;
};

const firstLine = (text: string): string =>
    (text.split("\n")[0] ?? "").slice(0, 240);

/** What the records know of the calls of a Ticket: its steps, the newest Input its agent read, each Approval. */
export interface CallsKnown {
    readonly steps: ReadonlyArray<CallStep>;
    /** The id of the newest Input in the agent's transcript. */
    readonly lastInput: string | undefined;
    /** The Approval a call asked for, by call id. */
    readonly approvalOf: (callId: string) => ApprovalRecord | undefined;
}

/** The call the agent's latest Report is about: the newest call that followed the newest message it read. */
const lastCall = (known: CallsKnown | undefined): CallStep | undefined => {
    const step = known?.steps.at(-1);

    return step === undefined || step.messageId !== known?.lastInput
        ? undefined
        : step;
};

/** The reason of a Report that stopped the work, told by what came of the call before it. */
const stopped = (
    report: { readonly state: string; readonly text: string; at: string },
    known: CallsKnown | undefined,
    retry: boolean
): Omit<WaitReason, "group" | "late"> => {
    const step = lastCall(known);
    const again: ReadonlyArray<WaitAction> = retry ? ["retry"] : [];
    const since = time(report.at);
    const detail = report.text;

    if (step?.state === "failed")
        return {
            kind: "failed-tool",
            said: `${step.tool} ran and failed: ${firstLine(step.output ?? "it gave no error text")}`,
            detail,
            since,
            actions: [...again, "answer", "stop"],
            tool: step.tool,
            callId: step.id,
        };

    if (step?.state === "invalid")
        return {
            kind: "failed-tool",
            said: step.said ?? `The arguments did not fit ${step.tool}.`,
            detail,
            since,
            actions: ["answer", ...again, "stop"],
            tool: step.tool,
            callId: step.id,
        };

    if (step?.state === "refused" && step.policy === true)
        return {
            kind: "refused-by-policy",
            said: step.said ?? `The Policy does not let ${step.tool} run.`,
            detail,
            since,
            actions: ["open-policy", ...again, "stop"],
            tool: step.tool,
            callId: step.id,
        };

    if (step?.state === "denied" || step?.state === "lapsed") {
        const asked = known?.approvalOf(step.id);

        return {
            kind:
                step.state === "denied" ? "denied-by-person" : "approval-lost",
            said:
                step.state === "lapsed"
                    ? `haumea restarted while ${step.tool} waited for your approval. The call did not run, and the wait was lost. Run it again and the agent asks again.`
                    : asked?.state === "expired"
                      ? `Nobody answered the approval of ${step.tool} in time, so the call did not run. The agent was told and stopped.`
                      : `A person denied ${step.tool}. The call did not run. The agent was told and stopped.`,
            detail,
            // The age is the age of the question that was asked first, not of the agent's line about it.
            since: asked?.askedAt || since,
            actions: [...again, "answer", "stop"],
            tool: step.tool,
            callId: step.id,
        };
    }

    if (report.state === "failed")
        return {
            kind: "failed-run",
            said: `The agent says that it failed: ${firstLine(report.text)}`,
            detail,
            since,
            actions: [...again, "answer", "stop"],
        };

    return {
        kind: "question",
        said: "The agent stopped and asks.",
        detail,
        since,
        actions: ["answer", ...again, "stop"],
    };
};

/**
 * Why `ticket` waits for a person at `now`, or nothing when it waits for nobody. It follows `waitingOf`, the one
 * rule of who acts next. `known` is what the records hold of its calls: without it a stopped Ticket reads as a
 * question, which is all the Ticket itself says.
 */
export const waitReason = (
    ticket: Ticket,
    pending: ReadonlyArray<ApprovalRequest>,
    now: number,
    known?: CallsKnown
): WaitReason | undefined => {
    const unchecked = (ticket.uncertain ?? []).filter(
        (entry) => entry.checkedAt === undefined
    );

    const first = unchecked[0];

    // A call that was cut while it ran: nobody knows whether it had its effect. It asks for a person also
    // after the work ended.
    if (first !== undefined)
        return ranked(
            {
                kind: "unknown-outcome",
                said:
                    unchecked.length === 1
                        ? `${first.tool} was cut while it ran: nobody knows whether it had its effect. Check the system before anyone repeats it.`
                        : `${unchecked.length} tool calls were cut while they ran: nobody knows whether they had their effect. Check the system before anyone repeats them.`,
                since: time(first.at),
                actions: ["check"],
                tool: first.tool,
                callId: first.callId,
            },
            now
        );

    if (!isOpen(ticket) || waitingOf(ticket, pending).on !== "person")
        return undefined;

    const request = pending.find((entry) => entry.ticketId === ticket.id);

    if (request !== undefined) {
        const callId = request.id.slice(ticket.id.length + 1);

        return ranked(
            {
                kind: "approval",
                said: `The agent wants to run ${request.tool} and asks first.`,
                since:
                    known?.approvalOf(callId)?.askedAt ||
                    time(currentAssignment(ticket)?.createdAt),
                actions: ["approve", "deny"],
                tool: request.tool,
                callId,
            },
            now
        );
    }

    const assignment = currentAssignment(ticket);
    const report = assignment?.report;

    if (assignment === undefined || report === undefined) return undefined;

    if (ticket.verifying?.asked === true)
        return ranked(
            {
                kind: "confirm-result",
                said: `${ticket.verifying.thread} did not confirm this result in time. Is it fixed?`,
                detail: report.text,
                since: time(ticket.verifying.until),
                actions: ["answer", "stop"],
            },
            now
        );

    return ranked(
        stopped(report, known, waitsForPerson(ticket, assignment)),
        now
    );
};
