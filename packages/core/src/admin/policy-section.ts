// Which section of the dashboard's Policy page decides a refusal of the Policy, by the refusal's code: a row of
// the outcomes and of the activity leads a person to the place that changes it.
import type { ReasonCode } from "../core/policy/reasons.ts";

/** The section of the dashboard's Policy page that decides a refusal. */
export type PolicySection = "work" | "people";

// Every code a Decision can hold, a refusal's and an override's, has its line here: a new code does not compile
// until someone says which section decides it, or that none does.
const SECTIONS: Readonly<Record<ReasonCode, PolicySection | undefined>> = {
    bot_not_listed: "people",
    not_allowed: "people",
    not_addressed: "people",
    admission_ignored: "people",
    no_rule_matches: "work",
    no_enabled_rule: "work",
    mode_off: "work",
    mode_observe: "work",
    // The routine of a conversation: no setting of the Policy page changes them.
    stop_refused: undefined,
    stop_not_explicit: undefined,
};

const decided = new Map<string, PolicySection | undefined>(
    Object.entries(SECTIONS)
);

/** The section of the Policy page that decides the refusal with this code. Nothing for a code no section owns. */
export const policySection = (code: string): PolicySection | undefined =>
    decided.get(code);
