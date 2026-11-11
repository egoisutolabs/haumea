// One Eval of one batch: what it reads of its Thread, the gate, one assessment of the admitted Triggers, and the
// judgement carried out and the batch settled in one transaction.
import { Cause, Effect } from "effect";
import { primaryOf, requeued, settled } from "../batch.ts";
import * as Membership from "../membership.ts";
import { policyVersion } from "../policy/config.ts";
import type { Candidate } from "../ports.ts";
import { evalGatePart, type Batch } from "./eval-gate.ts";
import type { EvalVerdicts } from "./eval-verdicts.ts";
import type { EnginePart } from "./part.ts";

export const evalRunPart = (part: EnginePart, verdicts: EvalVerdicts) => {
    const {
        store,
        policies,
        assessor,
        assessmentTimeout,
        command,
        updateThread,
        threadOf,
    } = part;

    const { admit } = evalGatePart(part);
    const { carryOut, unavailable, expire } = verdicts;

    /** One Eval of one batch: the gate, one assessment of the admitted Triggers, and the judgement carried out. */
    const runBatch = (key: string, ids: ReadonlyArray<string>) =>
        Effect.gen(function* () {
            const policy = yield* policies.current;
            const version = policyVersion(policy);
            const thread = yield* threadOf(key);

            const loaded = yield* Effect.forEach(
                Membership.toAssess(thread),
                (id) => store.ticket(id)
            );

            const onThread = loaded.flatMap((ticket) =>
                ticket === undefined ? [] : [ticket]
            );

            const stored = (yield* Effect.forEach(ids, (id) =>
                store.trigger(id)
            )).flatMap((trigger) => (trigger === undefined ? [] : [trigger]));

            // A message that a Ticket owns was accepted already (dsh: the replay of an accepted member uses its
            // acceptance). It is not assessed again, so a batch that is queued a second time opens no second
            // Ticket; the fresh messages beside it keep their Eval.
            const owned = yield* Effect.forEach(stored, (trigger) =>
                Effect.map(
                    store.disposition(trigger.id),
                    (disposition) => (disposition?.owners.length ?? 0) > 0
                )
            );

            const triggers = stored.filter((_, index) => owned[index] !== true);

            const admitted = yield* admit(policy, thread, onThread, triggers);
            const primary = primaryOf(admitted);

            if (primary === undefined) {
                yield* updateThread(key, settled);

                return "ignored" as const;
            }

            // The batch is every admitted Trigger; a refused one got its Decision in `admit`.
            const batch = admitted.map((entry) => entry.trigger);

            // A restart can cut an Eval after its acceptance committed. The acceptance stands: do not assess again.
            if (
                (yield* store.ticket(`k-${primary.trigger.id}`)) !== undefined
            ) {
                yield* updateThread(key, settled);

                return "accepted" as const;
            }

            const dispositions = yield* Effect.forEach(batch, (entry) =>
                store.disposition(entry.id)
            );

            const handedBack = dispositions.flatMap((disposition) =>
                disposition === undefined
                    ? []
                    : disposition.handedBack.map((entry) => ({
                          ...entry,
                          triggerId: disposition.triggerId,
                      }))
            );

            const candidate: Candidate = {
                trigger: primary.trigger,
                batch,
                thread,
                strength: primary.strength,
                tickets: onThread,
                policy,
                handedBack,
            };

            const full: Batch = {
                key,
                thread,
                policy,
                tickets: onThread,
                batch,
                primary,
            };

            return yield* assessor
                .assess(
                    primary.rules === undefined
                        ? candidate
                        : { ...candidate, rules: primary.rules }
                )
                .pipe(
                    Effect.timeout(assessmentTimeout),
                    Effect.matchEffect({
                        onFailure: (error) =>
                            Cause.isTimeoutError(error)
                                ? expire(full)
                                : unavailable(full, String(error)),
                        onSuccess: (assessment) =>
                            // The Policy is read in the transaction that commits the judgement: a revision saved
                            // after the model answered, and before this write, sends the batch back as well.
                            command((after) =>
                                Effect.gen(function* () {
                                    // A Decision made under an old Policy does not count: the batch goes back.
                                    if (
                                        policyVersion(
                                            yield* policies.current
                                        ) !== version
                                    ) {
                                        yield* updateThread(key, (latest) =>
                                            requeued(latest, false)
                                        );

                                        return "requeued" as const;
                                    }

                                    return yield* carryOut(
                                        full,
                                        assessment,
                                        after
                                    ).pipe(
                                        Effect.tap(() =>
                                            updateThread(key, settled)
                                        )
                                    );
                                })
                            ),
                    })
                );
        });

    return { runBatch };
};
