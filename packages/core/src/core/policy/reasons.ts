// Owns the sentence a person reads for a refusal that the Policy records as a code. The gate (`gate.ts`) and the
// judgment of an assessment (`judge.ts`) write the code into the Decision: it is short, stable and the same for every
// language of a reader. This file is the one mapping from each code to what happened and to the command, or the
// place of the dashboard, that changes it. The dashboard, the admin API and the log all read it.
import type { Trigger } from "../models/trigger.ts";

/** The codes of a refusal, as a Decision's `reason` holds them. */
export const REFUSAL_CODES = [
    "bot_not_listed",
    "not_allowed",
    "not_addressed",
    "no_rule_matches",
    "mode_off",
    "admission_ignored",
    "stop_refused",
    "stop_not_explicit",
] as const;

/** One code of a refusal. */
export type RefusalCode = (typeof REFUSAL_CODES)[number];

/**
 * The codes of an override: the assessor (the model) said accept, and the Policy made the Decision an ignore. Such
 * a Decision keeps what the model said in `assessed`, apart from this reason.
 */
export const OVERRIDE_CODES = ["mode_observe", "no_enabled_rule"] as const;

/** One code of an override. */
export type OverrideCode = (typeof OVERRIDE_CODES)[number];

/**
 * The codes of an answer that did not count: a person answered an Approval and may not answer one. The Trigger
 * ends with this Decision; it is never read as a message.
 */
export const ANSWER_CODES = ["approval_not_allowed"] as const;

/** One code of an answer that did not count. */
export type AnswerCode = (typeof ANSWER_CODES)[number];

/** Every code of the gate and of the judgement of an assessment. */
export type ReasonCode = RefusalCode | OverrideCode;

/** Every code a Decision's `reason` can hold: this file has a sentence for each. */
export type SaidCode = ReasonCode | AnswerCode;

/** What a sentence names: the Source, the sender and the row of the message that was refused. */
type About = Pick<Trigger, "source" | "actor" | "scope" | "addressed">;

/** The message whose Trigger is gone: the sentences still read, with a placeholder a person fills in. */
const UNKNOWN: About = {
    source: "<source>",
    actor: { source: "<source>", id: "<id>", human: true, name: "" },
    scope: { row: "<row>", observed: false },
};

const table = (about: About): string =>
    `the row ${about.scope.row} in the admission table of ${about.source} (the dashboard's Policy page)`;

const SENTENCES: Readonly<
    Record<SaidCode, (about: About, detail?: string) => string>
> = {
    bot_not_listed: ({ source, actor }) =>
        `This sender is a machine that is not on the bots list of ${source}. Add it: haumea policy bot ${source} ${actor.id}`,
    not_allowed: (about) =>
        `This person is not on the allowed list of ${about.source}, and haumea takes no work from other people here. Add the person: haumea policy allow ${about.source} ${about.actor.id}${
            about.addressed !== undefined || about.scope.observed
                ? `. To take such messages from everyone, change ${table(about)}.`
                : ""
        }`,
    not_addressed: (about) => {
        const start = `The ${about.actor.human ? "message" : "event"} was not addressed to haumea, and`;

        // Where the Source does not receive every message, no row of the table can admit one that is not addressed.
        if (!about.scope.observed)
            return `${start} ${about.source} does not receive every message of this place, so it does not count. ${about.actor.human ? "Mention haumea in the message." : `Send it to haumea, or make the row ${about.scope.row} one that the Source receives in full, in its settings (\`sources.${about.source}.settings\` in the config).`}`;

        return `${start} haumea does not act on such messages here. Mention haumea in the message, or change ${table(about)}.`;
    },
    no_rule_matches: (_about, detail) =>
        `Rules of the Policy are enabled, and none matches this event${detail === undefined ? ": the `when` of each rule leaves it out." : `. ${detail}`} To see what each rule decides for an event: haumea policy rule test <source> '<event json>'. To add a rule that matches: haumea policy rule add <id> --when source=<source>, or use the dashboard's Policy page.`,
    mode_off: () =>
        "The accept mode of the Policy is off, so haumea does not act on events by itself. Change it: haumea policy mode observe",
    mode_observe: () =>
        "The accept mode of the Policy is observe, so haumea records what it would start from this event and starts nothing by itself. To let it start such work: haumea policy mode auto",
    no_enabled_rule: ({ source }) =>
        `No rule of the Policy is enabled, so haumea starts no work from an event by itself. Add a rule: haumea policy rule add <id> --when source=${source}, or enable one: haumea policy rule enable <id> (haumea policy rule list shows the rules). The dashboard's Policy page does the same.`,
    admission_ignored: (about) =>
        `The Policy ignores events without a sender here. To have them judged, change ${table(about)}.`,
    approval_not_allowed: ({ source, actor }) =>
        actor.human
            ? `This person answered an Approval and is not on the allowed list of ${source}, so the answer did not count: the call still waits for an allowed person, and nothing else was started. Add the person: haumea policy allow ${source} ${actor.id}`
            : `A machine answered an Approval on ${source}, so the answer did not count: only an allowed person approves or denies a call.`,
    stop_refused: () =>
        "The message asked to stop a Ticket, and nothing was stopped: only a person can stop a Ticket, and only one that is open on this Thread. To stop a Ticket yourself, open it in the dashboard and choose Stop.",
    stop_not_explicit: ({ source, actor }) =>
        `The message asked to stop a Ticket, and nothing was stopped: only an allowed person who addresses haumea stops one. Mention haumea in the request, or add the person: haumea policy allow ${source} ${actor.id}. To stop a Ticket yourself, open it in the dashboard and choose Stop.`,
};

/**
 * The codes an operator changes by a setting: a list, a rule, the admission table or the accept mode. The other
 * codes are the routine of a conversation (a message that was not addressed to haumea, a stop that did not apply):
 * nobody has to change anything for them.
 */
const SETTING_CODES: ReadonlySet<string> = new Set<SaidCode>([
    "bot_not_listed",
    "not_allowed",
    "no_rule_matches",
    "no_enabled_rule",
    "mode_off",
    "mode_observe",
    "admission_ignored",
    "approval_not_allowed",
]);

/** Whether a Decision's `reason` is a code that a setting of the Policy changes. `haumea serve` prints those. */
export const changedBySetting = (reason: string): boolean =>
    SETTING_CODES.has(reason);

const isCode = (reason: string): reason is SaidCode =>
    Object.hasOwn(SENTENCES, reason);

/**
 * The sentence for a Decision's `reason` when it is a code, with the Source and the sender of its message in the
 * command. Nothing for a reason that is a sentence already, such as the assessor's own.
 */
export const refusalSentence = (
    reason: string,
    trigger: About | undefined,
    /** What the Decision recorded beside the code (`Decision.detail`), such as each rule's condition that failed. */
    detail?: string
): string | undefined =>
    isCode(reason) ? SENTENCES[reason](trigger ?? UNKNOWN, detail) : undefined;

/** A Decision's `reason` as a person reads it: the sentence of a code, or the reason itself. */
export const reasonText = (
    reason: string,
    trigger: About | undefined,
    detail?: string
): string => refusalSentence(reason, trigger, detail) ?? reason;
