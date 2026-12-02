// Owns the sample check of the Policy page: what a Policy would decide for one tool call, or for one event of a
// Source, with the reason. Nothing runs, no model is asked and nothing is written. The answer is the tool guard's
// (`toolRule`) and the gate's and judgement's (`sampleCheck`); this file asks them and words what they say.
import { Schema } from "effect";
import { Signal, type Trigger } from "../../core/models/trigger.ts";
import type { PolicyConfig } from "../../core/policy/config.ts";
import { sampleCheck } from "../../core/policy/sample.ts";
import { globMatches, toolRule } from "../../core/policy/tools.ts";
import { argumentFacts } from "../../executor/guard.ts";
import { ruleLabel } from "./tool-changes.ts";
import { TIER_TERMS, tierName } from "./terms.ts";

/** A tool call to try: the tool's name and its arguments as the agent would send them. */
export const SampleCall = Schema.Struct({
    tool: Schema.String.check(Schema.isMinLength(1)),
    args: Schema.Record(Schema.String, Schema.Json),
});

export type SampleCall = typeof SampleCall.Type;

/**
 * An event to try, with the fields of `haumea policy rule test`: `sender` is the id the Source gives the sender
 * (without one the event has no sender, as an alert has none), `person` says that the sender is a person and not
 * a machine, `addressed` that the message mentions haumea. `openWork` says that the conversation already has open
 * work, so the message is a follow-up.
 */
export const SampleEvent = Schema.Struct({
    source: Schema.String.check(Schema.isMinLength(1)),
    row: Schema.optionalKey(Schema.String),
    sender: Schema.optionalKey(Schema.String),
    person: Schema.optionalKey(Schema.Boolean),
    addressed: Schema.optionalKey(Schema.Boolean),
    signal: Schema.optionalKey(Signal),
    meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    text: Schema.optionalKey(Schema.String),
    openWork: Schema.optionalKey(Schema.Boolean),
});

export type SampleEvent = typeof SampleEvent.Type;

/** What a Policy decides for the sample. */
export interface Verdict {
    /** The answer in a few words: `may run`, `never`, `would start work`. */
    readonly answer: string;
    /** Whether the sample goes through: the call can run (also after a person's yes), or work can start. */
    readonly passes: boolean;
    /** The answer with its reason, as one sentence or two. */
    readonly said: string;
    /** What was tried on the way, in order: each rule that was looked at, with why it did or did not apply. */
    readonly steps: ReadonlyArray<string>;
}

/** What `policy` decides for a tool call: the first rule that matches, and the rules tried before it. */
export const tryCall = (policy: PolicyConfig, call: SampleCall): Verdict => {
    const facts = { tool: call.tool, args: argumentFacts(call.args) };
    const found = toolRule(policy, facts);
    const at = found === undefined ? -1 : policy.tools.indexOf(found);

    // Each earlier rule for this tool's name was tried and did not match: its conditions left the call out.
    const steps = policy.tools
        .slice(0, at === -1 ? policy.tools.length : at)
        .flatMap((rule, index) =>
            globMatches(rule.tool, call.tool)
                ? [
                      `Rule ${index + 1}, ${ruleLabel(rule)}, names the tool, and its conditions do not match these arguments.`,
                  ]
                : []
        );

    if (found === undefined)
        return {
            answer: "never",
            passes: false,
            said: `No tool rule matches \`${call.tool}\` with these arguments, so the call does not run. There is no default.`,
            steps,
        };

    const does = TIER_TERMS.find((term) => term.tier === found.tier)?.does;

    return {
        answer: tierName(found.tier),
        passes: found.tier !== "deny",
        said: `Rule ${at + 1}, ${ruleLabel(found)}, is the first that matches: ${found.tier} (${tierName(found.tier)}). ${does ?? ""}`.trim(),
        steps,
    };
};

/**
 * The Trigger of a sample event. A place that is not named is `events`, and the Source hears every message
 * there: so a message that does not mention haumea is judged by the admission row, not left out before it.
 */
export const sampleTrigger = (event: SampleEvent): Trigger => {
    const addressed =
        event.addressed === true ? { addressed: "mention" as const } : {};

    const meta = event.meta === undefined ? {} : { meta: event.meta };
    const signal = event.signal === undefined ? {} : { signal: event.signal };

    return {
        ...addressed,
        ...meta,
        ...signal,
        id: "sample",
        source: event.source,
        threads: ["sample"],
        actor: {
            source: event.source,
            id: event.sender ?? "",
            human: event.sender !== undefined && event.person === true,
        },
        scope: { row: event.row ?? "events", observed: true },
        text: event.text ?? "",
        channels: [],
        at: new Date(0).toISOString(),
    };
};

/** What `policy` decides for an event: whether it is let in, and under which work rules work could start. */
export const tryEvent = (policy: PolicyConfig, event: SampleEvent): Verdict => {
    const check = sampleCheck(
        policy,
        sampleTrigger(event),
        event.openWork === true
    );

    return {
        answer: check.opens ? "would start work" : "no work would start",
        passes: check.opens,
        said: check.said,
        // A refusal at the gate is the whole answer: no rule is asked after it.
        steps: check.gate.admitted
            ? [
                  `At the gate: ${check.gate.said}`,
                  ...check.rules.map(
                      (rule) => `Work rule \`${rule.id}\`: ${rule.said}`
                  ),
              ]
            : [],
    };
};
