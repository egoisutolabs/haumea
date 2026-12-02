// The tool calls of one Ticket as its page shows them: each call a step (what came of it, in haumea's sentence),
// with when it ran, the tool permission that decides such a call, the Approval that covered it and who answered
// it, and whether its outcome is unknown. It only reads; no rule of the host reads what it answers.
import { Effect, Option } from "effect";
import type { Prompt } from "effect/ai";
import type { Journal } from "../../agent/journal.ts";
import { decodeArgs } from "../../agent/loop.ts";
import type { ToolArgs } from "../../agent/tool.ts";
import type { ApprovalLog } from "../../core/approvals.ts";
import type { ApprovalState } from "../../core/approval-log.ts";
import { isOpen, type Ticket } from "../../core/models/ticket.ts";
import type { PolicyConfig } from "../../core/policy/config.ts";
import { toolRule } from "../../core/policy/tools.ts";
import type { Store } from "../../core/ports.ts";
import { argumentFacts } from "../../executor/guard.ts";
import {
    approvalIdOf,
    callIds,
    callSteps,
    type CallFacts,
    type CallStep,
} from "../person/steps.ts";
import type { DecidingRule } from "../tools.ts";

/**
 * The key in a Trigger's `meta` that says its sender's name is a claim: the dashboard has no sign-in, so the name
 * of who answered there is what that person typed, or nothing.
 */
export const CLAIMED = "claimed";

/** The value of that key for an answer with no name: the dashboard knows only that someone answered there. */
export const NO_NAME = "no name";

/** How many messages of each Thread are read to find who answered an Approval: the newest ones. */
const ANSWERS_READ = 200;

/** The Approval a call asked for, as a person reads it. */
export interface CallApproval {
    readonly id: string;
    readonly state: ApprovalState;
    /** When it was asked, in epoch milliseconds. Absent for a record older than the times. */
    readonly askedAt?: number | undefined;
    /** When it was answered or ended. */
    readonly settledAt?: number | undefined;
    /** Who approved or denied it, as their Source names them. Absent when nobody answered. */
    readonly by?: string | undefined;
    /**
     * The answer came from the dashboard, which has no sign-in: `by` is then the name the person at that browser
     * gave themselves, when they gave one, and nobody checked it.
     */
    readonly claimed?: boolean | undefined;
    /** The Source the answer came through. */
    readonly through?: string | undefined;
}

/**
 * One call of a Ticket. `state` is the step's, or `unknown`: the call was cut while it ran, so it may have had
 * its effect, and nobody knows.
 */
export interface CallRecord extends Omit<CallStep, "state"> {
    readonly state: CallStep["state"] | "unknown";
    /**
     * When the call started (its intent's `at`) and ended (its outcome's `endedAt`), in epoch milliseconds. A call
     * that never ran has neither; a call that was cut, and a record older than the times, has no end.
     */
    readonly startedAt?: number | undefined;
    readonly endedAt?: number | undefined;
    /** The tool permission that decides this call under the Policy as it is now. Absent: no rule names the tool. */
    readonly rule?: DecidingRule | undefined;
    readonly approval?: CallApproval | undefined;
    /** For a call with an unknown outcome: whether a person checked the system since. */
    readonly checked?: boolean | undefined;
}

/** The arguments of each call of a transcript, by call id. Arguments that are not one JSON object are none. */
const argumentsOf = (
    transcript: ReadonlyArray<Prompt.Message>
): ReadonlyMap<string, ToolArgs> =>
    new Map(
        transcript.flatMap((message) =>
            message.role === "assistant"
                ? message.content.flatMap((part) =>
                      part.type === "tool-call"
                          ? [
                                [
                                    part.id,
                                    Option.getOrElse(
                                        decodeArgs(part.params),
                                        (): ToolArgs => ({})
                                    ),
                                ] as const,
                            ]
                          : []
                  )
                : []
        )
    );

/** The rule of the Policy that decides a call of `tool` with `args`, with its number. */
export const decidingRule = (
    policy: PolicyConfig,
    tool: string,
    args: ToolArgs
): DecidingRule | undefined => {
    const rule = toolRule(policy, { tool, args: argumentFacts(args) });

    if (rule === undefined) return undefined;

    const number = policy.tools.indexOf(rule) + 1;

    return rule.args === undefined
        ? { number, pattern: rule.tool, tier: rule.tier }
        : { number, pattern: rule.tool, tier: rule.tier, when: rule.args };
};

/**
 * Who answered each Approval of the Ticket, by Approval id: the sender of the message that carried the verdict,
 * read from the Ticket's Threads.
 */
const answeredBy = (store: Store["Service"], ticket: Ticket) =>
    Effect.gen(function* () {
        const found = new Map<
            string,
            { by: string | undefined; claimed: boolean; through: string }
        >();

        for (const key of ticket.threads) {
            const thread = yield* store.thread(key);

            for (const id of (thread?.triggerIds ?? []).slice(-ANSWERS_READ)) {
                const trigger = yield* store.trigger(id);

                if (trigger?.approval !== undefined)
                    found.set(trigger.approval.approvalId, {
                        // An answer of the dashboard with no name given has no person: "Operator" is the
                        // Source's word for whoever sat there, not somebody's name.
                        by:
                            trigger.meta?.[CLAIMED] === NO_NAME
                                ? undefined
                                : (trigger.actor.name ?? trigger.actor.id),
                        claimed: trigger.meta?.[CLAIMED] !== undefined,
                        through: trigger.source,
                    });
            }
        }

        return found;
    });

/** The calls of `transcript`, the shown history of `ticket`, in the order they were made. */
export const callRecords = (
    services: {
        readonly store: Store["Service"];
        readonly journal: Journal["Service"];
        readonly log: ApprovalLog["Service"];
    },
    ticket: Ticket,
    transcript: ReadonlyArray<Prompt.Message>,
    policy: PolicyConfig
) =>
    Effect.gen(function* () {
        const { store, journal, log } = services;

        const facts = new Map(
            yield* Effect.forEach(callIds(transcript), (id) =>
                Effect.gen(function* () {
                    const found: CallFacts & {
                        readonly endedAt: number | undefined;
                    } = {
                        intent: yield* journal.intent(ticket.id, id),
                        approval: yield* log.get(approvalIdOf(ticket.id, id)),
                        // Absent for a call that was cut, and in a record older than the times.
                        endedAt: (yield* journal.outcome(ticket.id, id))
                            ?.endedAt,
                    };

                    return [id, found] as const;
                })
            )
        );

        const steps = callSteps(
            transcript,
            policy,
            (id) => facts.get(id) ?? { intent: undefined, approval: undefined },
            !isOpen(ticket)
        );

        const asked = steps.some(
            (step) => facts.get(step.id)?.approval !== undefined
        );

        const people = asked
            ? yield* answeredBy(store, ticket)
            : new Map<
                  string,
                  { by: string | undefined; claimed: boolean; through: string }
              >();

        const args = argumentsOf(transcript);

        const uncertain = new Map(
            (ticket.uncertain ?? []).map((entry) => [entry.callId, entry])
        );

        return steps.map((step): CallRecord => {
            const known = facts.get(step.id);
            const unknown = uncertain.get(step.id);

            // An absent fact is `undefined`, which the answer as JSON leaves out.
            return {
                ...step,
                // A call that was cut did not "fail": nobody knows what it did.
                state: unknown === undefined ? step.state : "unknown",
                checked: unknown && unknown.checkedAt !== undefined,
                // The intent is written when the call starts, the outcome when it ends (`executor/tool/run.ts`).
                startedAt: known?.intent?.at,
                endedAt: known?.endedAt,
                rule: decidingRule(policy, step.tool, args.get(step.id) ?? {}),
                approval: known?.approval && {
                    id: known.approval.request.id,
                    state: known.approval.state,
                    // A record older than the times was asked at 0.
                    askedAt: known.approval.askedAt || undefined,
                    settledAt: known.approval.settledAt,
                    ...people.get(known.approval.request.id),
                },
            };
        });
    });
