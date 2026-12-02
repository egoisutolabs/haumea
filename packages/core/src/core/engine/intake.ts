// Intake (dsh `Intake`): a Trigger comes in once, and is routed in the same transaction: an Approval's answer, the
// Tickets it reaches (and the wait it may confirm), or the queue of an Eval on its primary Thread.
import { Effect } from "effect";
import { approvalFromText } from "../approvals.ts";
import { enqueued } from "../batch.ts";
import * as Membership from "../membership.ts";
import type { Trigger } from "../models/trigger.ts";
import { listedPerson } from "../policy/admission.ts";
import type { PolicyConfig } from "../policy/config.ts";
import type { EnginePart } from "./part.ts";
import type { Evals } from "./evals.ts";
import { reachPart } from "./reach.ts";
import type { Replies } from "./replies.ts";
import type { Tickets } from "./tickets.ts";

/**
 * Where `admit` put a Trigger. `queued` means its Thread has an Eval to run. `ignored`: an answer to an Approval
 * from someone who may not answer one, recorded as refused and read by nobody.
 */
export type Admission =
    | "duplicate"
    | "approval"
    | "ignored"
    | "followup"
    | "queued";

/** The answer to a person who answers an Approval that no longer waits. */
const closedApproval = (id: string, state: string): string =>
    state === "superseded"
        ? `Approval ${id} is no longer open: the host restarted or the work stopped. The agent asks again if it still needs it.`
        : `Approval ${id} is closed already (${state}).`;

export const intakePart = (
    part: EnginePart,
    tickets: Tickets,
    evals: Evals,
    replies: Replies
) => {
    const {
        store,
        policies,
        approvals,
        command,
        updateThread,
        threadOf,
        decide,
    } = part;

    const { fanOut } = reachPart(part, tickets);

    /**
     * Only an allowed person answers an Approval, and only in a conversation where it was asked. An answer of
     * anybody else is refused with a Decision that says so, and ends there: it is not a message. Read as one, a
     * click of a person the Policy does not obey would go to an Eval as the text `approve <id>`, and an assessor
     * could start work from it.
     */
    const answerApproval = (trigger: Trigger, policy: PolicyConfig) =>
        Effect.gen(function* () {
            const answer = trigger.approval ?? approvalFromText(trigger.text);

            if (answer === undefined) return undefined;

            // The text of a machine's event is its own: only a click names an Approval for a machine.
            if (!trigger.actor.human && trigger.approval === undefined)
                return undefined;

            if (
                !trigger.actor.human ||
                listedPerson(policy, trigger.actor) === undefined
            ) {
                yield* decide(
                    trigger,
                    yield* threadOf(trigger.threads[0]),
                    policy,
                    { kind: "ignore", reason: "approval_not_allowed" }
                );

                return "ignored" as const;
            }

            if (yield* approvals.answer(answer, trigger.channels))
                return "approval" as const;

            // An answer to a card that no longer waits is answered, not taken for a new request.
            const closed = yield* approvals.closed(answer, trigger.channels);

            if (closed === undefined) return undefined;

            yield* replies.replyTo(
                trigger,
                closedApproval(closed.request.id, closed.state)
            );

            return "approval" as const;
        });

    /**
     * Store a Trigger once and route it, in one transaction. The claim is a unique write, so two deliveries of one
     * event cannot both record it.
     */
    const admit = (trigger: Trigger): Effect.Effect<Admission> =>
        command((after) =>
            Effect.gen(function* () {
                if (!(yield* store.claimTrigger(trigger)))
                    return "duplicate" as const;

                for (const key of trigger.threads)
                    yield* updateThread(key, (thread) =>
                        Membership.received(thread, trigger.id)
                    );

                const policy = yield* policies.current;

                const answered = yield* answerApproval(trigger, policy);

                if (answered !== undefined) return answered;

                if (yield* fanOut(trigger, policy, after))
                    return "followup" as const;

                yield* updateThread(trigger.threads[0], (thread) =>
                    enqueued(thread, trigger.id)
                );

                return "queued" as const;
            })
        ).pipe(
            Effect.withSpan("Engine.admit", {
                attributes: { trigger: trigger.id },
            })
        );

    /** `admit`, then the Eval when the Trigger went to one. */
    const receive = (trigger: Trigger) =>
        Effect.gen(function* () {
            const admission = yield* admit(trigger);

            return admission === "queued"
                ? yield* evals.drain(trigger.threads[0])
                : admission;
        });

    /** A Trigger that does not run, such as a schedule's missed run: stored, with an `ignore` Decision that says why. */
    const skip = (trigger: Trigger, reason: string) =>
        command(() =>
            Effect.gen(function* () {
                yield* store.saveTrigger(trigger);
                yield* decide(
                    trigger,
                    yield* threadOf(trigger.threads[0]),
                    yield* policies.current,
                    { kind: "ignore", reason }
                );
            })
        );

    return { admit, receive, skip };
};

export type Intake = ReturnType<typeof intakePart>;
