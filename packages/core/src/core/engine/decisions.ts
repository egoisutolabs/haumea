// The write of a Decision: its id comes from its Trigger, so a repeat writes the same record. A new judgment of the
// same Trigger keeps the one it replaces in `earlier`.
import { Effect } from "effect";
import { EARLIER_KEPT, type Decision } from "../models/decision.ts";
import type { Thread } from "../models/thread.ts";
import type { Trigger } from "../models/trigger.ts";
import { policyVersion, type PolicyConfig } from "../policy/config.ts";
import type { Store } from "../ports.ts";

/** A Decision as a later one keeps it. */
const past = (decision: Decision) => {
    const kept = {
        kind: decision.kind,
        reason: decision.reason,
        policyVersion: decision.policyVersion,
        at: decision.at,
    };

    return decision.ticketId === undefined
        ? kept
        : { ...kept, ticketId: decision.ticketId };
};

export const decisionWriter =
    (store: Store["Service"], now: Effect.Effect<string>) =>
    (
        trigger: Trigger,
        thread: Thread,
        policy: PolicyConfig,
        fields: Pick<Decision, "kind" | "reason"> &
            Partial<Pick<Decision, "ticketId" | "wouldAccept" | "triggerIds">>
    ) =>
        Effect.gen(function* () {
            const id = `d-${trigger.id}`;

            const before = (yield* store.decisions(thread.key)).find(
                (entry) => entry.id === id
            );

            // The same judgment written again (a restart cut the Eval after its write) is no new one.
            const replaced =
                before !== undefined &&
                (before.kind !== fields.kind ||
                    before.reason !== fields.reason ||
                    before.ticketId !== fields.ticketId);

            const earlier = replaced
                ? [...(before.earlier ?? []), past(before)].slice(-EARLIER_KEPT)
                : (before?.earlier ?? []);

            const judged: Decision = {
                id,
                threadKey: thread.key,
                triggerId: trigger.id,
                policyVersion: policyVersion(policy),
                at: yield* now,
                ...fields,
            };

            const decision: Decision =
                earlier.length > 0 ? { ...judged, earlier } : judged;

            yield* store.saveDecision(decision);
            yield* Effect.logInfo("decision", {
                trigger: trigger.id,
                kind: decision.kind,
                reason: decision.reason,
            });

            return decision;
        });
