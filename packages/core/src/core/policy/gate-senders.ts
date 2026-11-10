// The gate's rules for each kind of sender: a person, and a bot or an event without a sender.
import { Data } from "effect";
import type { MandateBasis, Strength } from "../models/mandate.ts";
import type { Trigger } from "../models/trigger.ts";
import {
    admissionCell,
    admissionOf,
    listedBot,
    listedPerson,
} from "./admission.ts";
import type { PolicyConfig } from "./config.ts";

/** The result of the gate: the deterministic first layer of an Eval. */
export type GateResult = Data.TaggedEnum<{
    /** `rules`: for an inferred Trigger, the enabled rules whose `when` holds, when every enabled rule has one. */
    Admitted: {
        readonly strength: Strength;
        readonly basis: MandateBasis;
        readonly rules?: ReadonlyArray<string>;
    };
    Refused: { readonly reason: string };
}>;

export const GateResult = Data.taggedEnum<GateResult>();

export const gateHuman = (
    policy: PolicyConfig,
    trigger: Trigger,
    threadHasTickets: boolean
): GateResult => {
    const allowed = listedPerson(policy, trigger.actor) !== undefined;
    const addressed = trigger.addressed !== undefined;
    const { row, observed } = trigger.scope;
    const source = trigger.source;

    if (allowed && addressed) {
        return GateResult.Admitted({
            strength: "explicit",
            basis: { via: "addressed", source, row },
        });
    }

    const cell = admissionCell(allowed, addressed);
    // An unaddressed message counts only where the Source receives every message.
    const receivable = addressed || observed;

    const admission = receivable
        ? admissionOf(policy, source, row, cell)
        : "ignore";

    const basis: MandateBasis = { via: "admission", source, row, cell };

    // An explicit cell comes first, so the Tickets on a Thread never weaken an explicit request.
    if (admission === "explicit")
        return GateResult.Admitted({ strength: "explicit", basis });

    // A direct chat belongs to its one sender, and an unlisted follow-up needs an accept mode other than off.
    const directFromStranger = trigger.addressed === "direct" && !allowed;

    if (
        !directFromStranger &&
        (allowed || policy.mode !== "off") &&
        threadHasTickets
    ) {
        const strength = allowed ? "explicit" : "inferred";

        return GateResult.Admitted({
            strength,
            basis: { via: "followup", source, row },
        });
    }

    if (admission === "inferred" && policy.mode !== "off") {
        return GateResult.Admitted({ strength: "inferred", basis });
    }

    return GateResult.Refused({
        reason: allowed ? "not_addressed" : "not_allowed",
    });
};

export const gateMachine = (
    policy: PolicyConfig,
    trigger: Trigger
): GateResult => {
    const { row, observed } = trigger.scope;
    const source = trigger.source;
    const senderless = trigger.actor.id === "";
    const bot = senderless ? undefined : listedBot(policy, trigger.actor);

    if (!senderless && bot === undefined)
        return GateResult.Refused({ reason: "bot_not_listed" });

    if (trigger.addressed === undefined && !observed)
        return GateResult.Refused({ reason: "not_addressed" });

    if (policy.mode === "off")
        return GateResult.Refused({ reason: "mode_off" });

    if (bot !== undefined)
        return GateResult.Admitted({
            strength: "inferred",
            basis: { via: "bot", source, row },
        });

    // A senderless event, such as a monitor alert, uses the last cell of its row.
    if (
        admissionOf(policy, source, row, "unlistedUnaddressed") !== "inferred"
    ) {
        return GateResult.Refused({ reason: "admission_ignored" });
    }

    const basis: MandateBasis = {
        via: "admission",
        source,
        row,
        cell: "unlistedUnaddressed",
    };

    return GateResult.Admitted({ strength: "inferred", basis });
};
