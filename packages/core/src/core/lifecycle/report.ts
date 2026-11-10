// Recording a Report of the current Assignment. What the Report causes (messages, an end, a wait) is the Engine's.
import type { Report } from "../models/report.ts";
import type { Ticket } from "../models/ticket.ts";
import type { ReportInput } from "../ports.ts";
import { current, isLive, withAssignment, type Need } from "./assignment.ts";
import { next, refused, type Step } from "./step.ts";
import { cancelWaits, withoutWait } from "./waiting.ts";

/** How long a `ready` result waits for its confirmation, when the Report names no time, and at most. */
export const VERIFY_MINUTES = { default: 120, max: 24 * 60 };

type Verify = NonNullable<ReportInput["verify"]>;

/** A verify request of a Report, with a known Thread and a time inside the limits. */
export const normalVerify = (verify: Verify): Verify | undefined => {
    const thread = verify.thread.trim();

    const minutes = Number.isFinite(verify.minutes)
        ? Math.round(verify.minutes)
        : 0;

    if (thread === "") return undefined;

    return {
        thread,
        minutes:
            minutes <= 0
                ? VERIFY_MINUTES.default
                : Math.min(minutes, VERIFY_MINUTES.max),
    };
};

/**
 * Record a Report on the Ticket and on its Assignment. The worker reports only from a running Assignment; the
 * host's own Report about an Assignment that could not start (the self-repair pass) passes `need: "live"`.
 * Any Report ends the wait of an earlier result. The recorded Report is the last of `ticket.reports`.
 */
export const record = (
    ticket: Ticket | undefined,
    assignmentId: string,
    input: ReportInput,
    at: string,
    need: Need
): Step => {
    const found = current(ticket, assignmentId, need);

    if (!isLive(found)) return refused(found.reason);

    const { verify: asked, ...rest } = input;

    const verify =
        input.state === "ready" && asked !== undefined
            ? normalVerify(asked)
            : undefined;

    const plain: Report = { ...rest, at };
    const entry: Report = verify === undefined ? plain : { ...plain, verify };

    return next(
        {
            ...withAssignment(withoutWait(found.ticket), {
                ...found.assignment,
                report: entry,
            }),
            reports: [...found.ticket.reports, entry],
        },
        cancelWaits(found.ticket)
    );
};
