// The Policy configuration: who may start work through each Source, the proactive rules, the accept mode, and the tool
// tiers. The schemas, and the version that every Mandate records.
import { Hash, Schema } from "effect";

/** What an admission cell grants a message. */
export const Admission = Schema.Literals(["explicit", "inferred", "ignore"]);

export type Admission = typeof Admission.Type;

const Weak = Schema.Literals(["inferred", "ignore"]);

/** An optional field with the sentence an editor shows for it. */
const said = <S extends Schema.Top>(schema: S, description: string) =>
    Schema.optionalKey(schema.annotate({ description }));

/** One receiving scope of a Source, such as a Teams channel. A missing cell uses its default. */
export const AdmissionRow = Schema.Struct({
    listedUnaddressed: said(
        Weak,
        "A message of an allowed person that does not address haumea: inferred (a rule may match it) or ignore."
    ),
    unlistedAddressed: said(
        Admission,
        "A message that addresses haumea from a person who is not allowed: explicit, inferred or ignore."
    ),
    unlistedUnaddressed: said(
        Weak,
        "A message of anyone else, or an event without a sender, such as an alert: inferred or ignore."
    ),
});

export type AdmissionRow = typeof AdmissionRow.Type;

/** A person or bot on a Source's list, in that Source's own identity. */
export const Listed = Schema.Struct({
    // dsh's bounds. An empty id would match the empty actor id of a senderless event.
    id: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(200)
    ).annotate({
        description:
            "The id the Source gives the sender, such as a Teams user id or a GitHub login.",
    }),
    name: said(
        Schema.String.check(Schema.isMaxLength(100)),
        "A name for people to read. It decides nothing."
    ),
});

export type Listed = typeof Listed.Type;

/** A Source's part of the Policy. Identities on different Sources are never mapped to each other. */
export const SourcePolicy = Schema.Struct({
    allowed: Schema.Array(Listed).annotate({
        description:
            "The people who may ask haumea for work on this Source and approve its tool calls.",
    }),
    bots: Schema.Array(Listed).annotate({
        description:
            "The bots of this Source whose messages count as events without a person.",
    }),
    admission: Schema.Record(Schema.String, AdmissionRow).annotate({
        description:
            "What a message may become, by the row it came in on, such as one Teams channel.",
    }),
});

export type SourcePolicy = typeof SourcePolicy.Type;

/** A kind of proactive work. Its instruction goes to the Executor of each Ticket it matched. */
const OneOrMore = Schema.Union([Schema.String, Schema.Array(Schema.String)]);

/**
 * Which events a rule can match, from the fields a Trigger carries; every key given must hold. A string may be a
 * glob (`ops-*`). `signal: "none"` is an event with no signal. A rule without `when` is matched by the model only.
 */
export const When = Schema.Struct({
    source: said(
        OneOrMore,
        "The Source id, or a list of them. A glob such as ops-* matches."
    ),
    row: said(
        OneOrMore,
        "The admission row the event came in on, or a list of them."
    ),
    signal: said(
        Schema.Literals(["failing", "recovered", "none"]),
        "What the event says of the state it reports. none is an event with no signal."
    ),
    meta: said(
        Schema.Record(Schema.String, Schema.String),
        'Facts of the event that must hold, by key, such as { "branch": "main" }. The Source kind names the keys.'
    ),
});

export type When = typeof When.Type;

/** The most characters of a rule's name and of its instruction (dsh's limits). */
export const RULE_NAME_CHARS = 100;

export const RULE_INSTRUCTION_CHARS = 2_000;

export const Rule = Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/^[a-z0-9_-]{1,80}$/)).annotate({
        description:
            "The rule's id: lower-case letters, digits, _ and -. Each Mandate records it.",
    }),
    // dsh's bounds: a rule that says nothing gives the assessor nothing to match, and its agent nothing to do.
    name: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(RULE_NAME_CHARS)
    ).annotate({ description: "A short name for people to read." }),
    enabled: Schema.Boolean.annotate({
        description: "Whether events can match this rule.",
    }),
    instruction: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(RULE_INSTRUCTION_CHARS)
    ).annotate({
        description:
            "Which events the rule is for and what the agent does about them, in plain words.",
    }),
    when: said(
        When,
        "Which events can match, from the fields of the event. Without it the model alone decides."
    ),
    // It has an effect only on a tool whose tier is `auto`: the tool rules still decide what can run at all.
    // Without it, work that no person asked for asks before each write.
    tools: said(
        Schema.Array(Schema.String),
        "Globs of the auto-tier tools that work under this rule runs without a question."
    ),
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
    tool: Schema.String.annotate({
        description:
            "A tool name, or a glob where * matches any text, such as jenkins_*.",
    }),
    args: said(
        Schema.Record(Schema.String, Schema.String),
        "Globs that the call's arguments must match, by argument name."
    ),
    tier: ToolTier.annotate({
        description:
            "How a matching call runs: read (it runs), auto (it writes without a question for work a person asked for), confirm (a person approves it), deny (never).",
    }),
});

export type ToolRule = typeof ToolRule.Type;

export const AcceptMode = Schema.Literals(["off", "observe", "auto"]);

export type AcceptMode = typeof AcceptMode.Type;

/** The complete Policy configuration. Its version covers every field. */
export const PolicyConfig = Schema.Struct({
    mode: AcceptMode.annotate({
        description:
            "What a matched rule may do: off (nothing), observe (record what it would do) or auto (open a Ticket).",
    }),
    // A Mandate names its rules by id: two rules of one id would make that name mean two things.
    rules: Schema.Array(Rule)
        .annotate({
            description:
                "The kinds of work haumea may start by itself, such as a failed build of main.",
        })
        .check(
            Schema.makeFilter(
                (rules) =>
                    new Set(rules.map((rule) => rule.id)).size ===
                        rules.length || "each rule needs an id of its own"
            )
        ),
    sources: Schema.Record(Schema.String, SourcePolicy).annotate({
        description:
            "Who may start work through each Source, by the Source's id.",
    }),
    tools: Schema.Array(ToolRule).annotate({
        description:
            "The tool rules. The first rule that matches a call decides it; a tool no rule matches cannot run.",
    }),
});

export type PolicyConfig = typeof PolicyConfig.Type;

/** A stable identifier of the Policy. Every Mandate records the version it was accepted under. */
export const policyVersion = (policy: PolicyConfig): string =>
    `p${(Hash.string(JSON.stringify(policy)) >>> 0).toString(16)}`;
