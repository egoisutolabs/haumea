// The Policy configuration: who may start work through each Source, the proactive rules, the accept mode, and the tool
// tiers. The schemas, and the version that every Mandate records.
import { Hash, Schema } from "effect";

/** What an admission cell grants a message. */
export const Admission = Schema.Literals(["explicit", "inferred", "ignore"]);

export type Admission = typeof Admission.Type;

const Weak = Schema.Literals(["inferred", "ignore"]);

/** One receiving scope of a Source, such as a Teams channel. A missing cell uses its default. */
export const AdmissionRow = Schema.Struct({
    listedUnaddressed: Schema.optionalKey(Weak),
    unlistedAddressed: Schema.optionalKey(Admission),
    unlistedUnaddressed: Schema.optionalKey(Weak),
});

export type AdmissionRow = typeof AdmissionRow.Type;

/** A person or bot on a Source's list, in that Source's own identity. */
export const Listed = Schema.Struct({
    // dsh's bounds. An empty id would match the empty actor id of a senderless event.
    id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
    name: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
});

export type Listed = typeof Listed.Type;

/** A Source's part of the Policy. Identities on different Sources are never mapped to each other. */
export const SourcePolicy = Schema.Struct({
    allowed: Schema.Array(Listed),
    bots: Schema.Array(Listed),
    admission: Schema.Record(Schema.String, AdmissionRow),
});

export type SourcePolicy = typeof SourcePolicy.Type;

/** A kind of proactive work. Its instruction goes to the Executor of each Ticket it matched. */
const OneOrMore = Schema.Union([Schema.String, Schema.Array(Schema.String)]);

/**
 * Which events a rule can match, from the fields a Trigger carries; every key given must hold. A string may be a
 * glob (`ops-*`). `signal: "none"` is an event with no signal. A rule without `when` is matched by the model only.
 */
export const When = Schema.Struct({
    /** The Source id. */
    source: Schema.optionalKey(OneOrMore),
    /** The receiving scope's row. */
    row: Schema.optionalKey(OneOrMore),
    signal: Schema.optionalKey(
        Schema.Literals(["failing", "recovered", "none"])
    ),
    /** Facts of the Source, by key, such as `{ "branch": "main" }`; the keys are the Source kind's contract. */
    meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
});

export type When = typeof When.Type;

/** The most characters of a rule's name and of its instruction (dsh's limits). */
export const RULE_NAME_CHARS = 100;

export const RULE_INSTRUCTION_CHARS = 2_000;

export const Rule = Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{1,80}$/)),
    // dsh's bounds: a rule that says nothing gives the assessor nothing to match, and its agent nothing to do.
    name: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(RULE_NAME_CHARS)
    ),
    enabled: Schema.Boolean,
    instruction: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(RULE_INSTRUCTION_CHARS)
    ),
    when: Schema.optionalKey(When),
    /**
     * The tools (globs of tool names) that work under this rule runs without a question. It has an effect only on
     * a tool whose tier is `auto`: the tool rules still decide what can run at all. Without it, work that no
     * person asked for asks before each write.
     */
    tools: Schema.optionalKey(Schema.Array(Schema.String)),
});

export type Rule = typeof Rule.Type;

/**
 * How a tool call may run.
 * - `read`: it runs.
 * - `auto`: it writes and runs without a question, for an explicit Mandate.
 * - `confirm`: it waits until an allowed person approves it in the Ticket's conversation.
 * - `deny`: it never runs.
 */
export const ToolTier = Schema.Literals(["read", "auto", "confirm", "deny"]);

export type ToolTier = typeof ToolTier.Type;

/** A tool rule. `tool` and each `args` value are globs where `*` matches any text. The first match wins. */
export const ToolRule = Schema.Struct({
    tool: Schema.String,
    args: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    tier: ToolTier,
});

export type ToolRule = typeof ToolRule.Type;

export const AcceptMode = Schema.Literals(["off", "observe", "auto"]);

export type AcceptMode = typeof AcceptMode.Type;

/** The complete Policy configuration. Its version covers every field. */
export const PolicyConfig = Schema.Struct({
    mode: AcceptMode,
    // A Mandate names its rules by id: two rules of one id would make that name mean two things.
    rules: Schema.Array(Rule).check(
        Schema.makeFilter(
            (rules) =>
                new Set(rules.map((rule) => rule.id)).size === rules.length ||
                "each rule needs an id of its own"
        )
    ),
    sources: Schema.Record(Schema.String, SourcePolicy),
    tools: Schema.Array(ToolRule),
});

export type PolicyConfig = typeof PolicyConfig.Type;

/** A stable identifier of the Policy. Every Mandate records the version it was accepted under. */
export const policyVersion = (policy: PolicyConfig): string =>
    `p${(Hash.string(JSON.stringify(policy)) >>> 0).toString(16)}`;
