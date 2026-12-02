// What one Eval works on: the batch it reads of its Thread, and the gate that admits each Trigger of the batch or
// refuses it with its Decision.
import { Effect } from "effect";
import type { Admitted } from "../../batch.ts";
import type { Thread } from "../../models/thread.ts";
import { isOpen, type Ticket } from "../../models/ticket.ts";
import type { Trigger } from "../../models/trigger.ts";
import type { PolicyConfig } from "../../policy/config.ts";
import { gate } from "../../policy/gate.ts";
import type { EnginePart } from "../part.ts";

/** What one Eval reads of its Thread: the Policy, the Thread, its Tickets and the batch's Triggers. */
export interface Batch {
    readonly key: string;
    readonly thread: Thread;
    readonly policy: PolicyConfig;
    readonly tickets: ReadonlyArray<Ticket>;
    /** Every admitted Trigger of the batch, for the records of the Eval: its Decision names them. */
    readonly batch: ReadonlyArray<Trigger>;
    /**
     * The same Triggers, each with its own gate result. The primary gives the Eval its strength; what each
     * Trigger is to the work is decided from its own result (`policy/judge.ts`, `openStanding` and
     * `attachStanding`), never from the primary's.
     */
    readonly admitted: ReadonlyArray<Admitted>;
    readonly primary: Admitted;
}

export const evalGatePart = (part: EnginePart) => {
    const { decide } = part;

    /** The gate for each Trigger of the batch; a refused one gets its Decision now. */
    const admit = (
        policy: PolicyConfig,
        thread: Thread,
        tickets: ReadonlyArray<Ticket>,
        triggers: ReadonlyArray<Trigger>
    ) =>
        Effect.gen(function* () {
            const admitted: Array<Admitted> = [];

            for (const trigger of triggers) {
                const result = gate(policy, trigger, tickets.some(isOpen));

                if (result._tag === "Refused")
                    yield* decide(
                        trigger,
                        thread,
                        policy,
                        result.detail === undefined
                            ? { kind: "ignore", reason: result.reason }
                            : {
                                  kind: "ignore",
                                  reason: result.reason,
                                  detail: result.detail,
                              }
                    );
                else {
                    const entry: Admitted = {
                        trigger,
                        strength: result.strength,
                        basis: result.basis,
                    };

                    const ruled: Admitted =
                        result.rules === undefined
                            ? entry
                            : { ...entry, rules: result.rules };

                    admitted.push(
                        result.refusedAlone === undefined
                            ? ruled
                            : { ...ruled, refusedAlone: result.refusedAlone }
                    );
                }
            }

            return admitted;
        });

    return { admit };
};
