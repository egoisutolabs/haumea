// One Eval of one batch: what it reads of its Thread, the gate, one assessment of the admitted Triggers, and the
// judgement carried out and the batch settled in one transaction. The commit checks the assessment under the current
// Policy again.
import { Effect, Cause } from "effect";
import { requeued, settled, primaryOf } from "../../batch.ts";
import { policyVersion } from "../../policy/config.ts";
import { AssessorError, type Assessment, type Candidate } from "../../ports.ts";
import type { EnginePart } from "../part.ts";
import * as Membership from "../../membership.ts";
import { type Batch, evalGatePart } from "./gate.ts";
import type { EvalJudgements } from "./judgements.ts";

/** Commit the judgement, or requeue the batch if its Policy changed. */
export const evalCommitPart = (
    part: EnginePart,
    judgements: EvalJudgements
) => {
    const { policies, command, updateThread } = part;
    const { carryOut } = judgements;

    const commit = (full: Batch, assessment: Assessment, version: string) =>
        command((after) =>
            Effect.gen(function* () {
                // A Decision made under an old Policy does not count: the batch goes back.
                if (policyVersion(yield* policies.current) !== version) {
                    yield* updateThread(full.key, (latest) =>
                        requeued(latest, false)
                    );

                    return "requeued" as const;
                }

                return yield* carryOut(full, assessment, after).pipe(
                    Effect.tap(() => updateThread(full.key, settled))
                );
            })
        );

    return { commit };
};

/** Gather and assess one admitted batch, then commit its judgement. */
export const evalRunPart = (part: EnginePart, judgements: EvalJudgements) => {
    const {
        store,
        policies,
        assessor,
        assessmentTimeout,
        updateThread,
        threadOf,
    } = part;

    const { admit } = evalGatePart(part);
    const { unavailable, expire } = judgements;
    const { commit } = evalCommitPart(part, judgements);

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
                admitted,
                primary,
            };

            return yield* assessor
                .assess(
                    primary.rules === undefined
                        ? candidate
                        : { ...candidate, rules: primary.rules }
                )
                .pipe(
                    // An assessor that breaks is an assessment that failed: the message gets its Decision and the
                    // Thread its next Eval. Left as a defect, the batch would stay claimed with no Eval to end it.
                    Effect.catchDefect((defect) =>
                        Effect.fail(
                            new AssessorError({
                                message: `The part of haumea that judges messages failed: ${Cause.pretty(Cause.die(defect)).split("\n")[0] ?? "no cause given"}`,
                            })
                        )
                    ),
                    Effect.timeout(assessmentTimeout),
                    Effect.matchEffect({
                        onFailure: (error) =>
                            Cause.isTimeoutError(error)
                                ? (assessor.expired ?? Effect.void).pipe(
                                      Effect.andThen(expire(full))
                                  )
                                : unavailable(full, error.message),
                        onSuccess: (assessment) =>
                            // The Policy is read in the transaction that commits the judgement: a revision saved
                            // after the model answered, and before this write, sends the batch back as well.
                            commit(full, assessment, version),
                    })
                );
        });

    return { runBatch };
};
