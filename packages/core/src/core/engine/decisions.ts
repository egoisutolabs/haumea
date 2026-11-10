// The write of a Decision: its id comes from its Trigger, so a repeat writes the same record.
import { Effect } from "effect";
import type { Decision } from "../models/decision.ts";
import type { Thread } from "../models/thread.ts";
import type { Trigger } from "../models/trigger.ts";
import { policyVersion, type PolicyConfig } from "../policy/config.ts";
import type { Store } from "../ports.ts";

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
            const decision: Decision = {
                id: `d-${trigger.id}`,
                threadKey: thread.key,
                triggerId: trigger.id,
                policyVersion: policyVersion(policy),
                at: yield* now,
                ...fields,
            };

            yield* store.saveDecision(decision);
            yield* Effect.logInfo("decision", {
                trigger: trigger.id,
                kind: decision.kind,
                reason: decision.reason,
            });

            return decision;
        });
