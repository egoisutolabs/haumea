// The wait of a `ready` result for an event that confirms it: the wait starts with a deadline, the event ends the
// Ticket as completed, and a deadline that passes asks a person one time.
import { Clock, Effect, Option } from "effect";
import { ask, wait } from "../../lifecycle/waiting.ts";
import type { Ticket } from "../../models/ticket.ts";
import type { Trigger } from "../../models/trigger.ts";
import type { ReportInput } from "../../ports.ts";
import type { After, EnginePart } from "../part.ts";
import type { Replies } from "../replies.ts";
import type { TicketWork } from "./work.ts";
import { decodeTimer, TicketTimers } from "../timers.ts";

export const ticketWaitsPart = (
    part: EnginePart,
    work: TicketWork,
    replies: Replies
) => {
    const { store, command, apply } = part;
    const { followThread, end } = work;

    /** The event that a result waited for came: the person sees it, and the Ticket ends as completed. */
    const confirm = (ticket: Ticket, trigger: Trigger, after: After) =>
        Effect.gen(function* () {
            yield* replies.speak(
                ticket,
                "result",
                `Confirmed: ${trigger.text.split("\n")[0]?.slice(0, 200) ?? ""}`,
                `confirmed${ticket.reports.length}`
            );
            yield* end(
                ticket,
                { by: "executor", outcome: "completed" },
                `confirmed by ${trigger.id}`,
                after
            );
        });

    /** A `ready` result that waits for an event on `verify.thread`, with a deadline. */
    const startWait = (
        ticket: Ticket,
        assignmentId: string,
        since: string,
        verify: NonNullable<ReportInput["verify"]>
    ) =>
        Effect.gen(function* () {
            const followed = yield* followThread(ticket, verify.thread);

            const due =
                (yield* Clock.currentTimeMillis) + verify.minutes * 60_000;

            yield* apply(
                wait(followed, assignmentId, verify.thread, since, due)
            );
        });

    // The timers of the waits.

    /** No event confirmed a result in time: ask a person one time. A later `recovered` event still ends the wait. */
    const verifyDue = (payload: string) =>
        command(() =>
            Effect.gen(function* () {
                const due = decodeTimer(TicketTimers.verify, payload);

                if (Option.isNone(due)) return;

                // Only the live wait of the current Assignment asks, one time.
                const asked = yield* apply(
                    ask(
                        yield* store.ticket(due.value.ticketId),
                        due.value.since
                    )
                );

                if (asked?.verifying === undefined) return;

                yield* replies.speak(
                    asked,
                    "attention",
                    `"${asked.title}": ${asked.verifying.thread} did not confirm the result in time. Is it fixed? Answer here. A later recovery still closes the work.`,
                    `verify${asked.reports.length}`
                );
            })
        );

    return { confirm, startWait, verifyDue };
};
