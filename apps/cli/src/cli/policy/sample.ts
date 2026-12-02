// `haumea policy rule test <source> '<event json>'`: what the Policy in force would decide for one event. It asks
// the runtime's own sample check, calls no model and no tool, and writes nothing.
import {
    configMistakes,
    mistakesText,
} from "@haumea/core/app/config/explain.ts";
import { Signal, type Trigger } from "@haumea/core/core/models/trigger.ts";
import type { PolicyConfig } from "@haumea/core/core/policy/config.ts";
import {
    sampleCheck,
    type SampleCheck,
} from "@haumea/core/core/policy/sample.ts";
import { Effect, Schema } from "effect";
import { parse, Problem, setupOf, type Context } from "../context.ts";
import { fieldsAt } from "../setup-file.ts";
import { usageProblem } from "../usage.ts";
import { policyOf } from "./place.ts";

/** The facts of an event that the gate and the rules read. Every field has a default. */
const Event = Schema.Struct({
    sender: Schema.optionalKey(Schema.String),
    person: Schema.optionalKey(Schema.Boolean),
    addressed: Schema.optionalKey(Schema.Boolean),
    row: Schema.optionalKey(Schema.String),
    signal: Schema.optionalKey(Signal),
    meta: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    text: Schema.optionalKey(Schema.String),
});

/** The fields of the event JSON, for the help and for a mistake. */
export const EVENT_FIELDS =
    '`sender` (the id the Source gives the sender; none is an event without a sender), `person` (true for a person, false for a machine; false when not given), `addressed` (true when the message addresses haumea), `row` (the admission row; the Source\'s one row, or `events`), `signal` ("failing" or "recovered"), `meta` ({"key": "value"}) and `text`';

const eventOf = (text: string): typeof Event.Type => {
    let value: Schema.Json;

    try {
        value = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
            text
        );
    } catch (error) {
        throw new Problem(
            `The event is not JSON: ${text}. Write it in single quotes, such as '{"sender": "jenkins", "signal": "failing"}'. Its fields: ${EVENT_FIELDS}.`,
            { cause: error }
        );
    }

    try {
        return Schema.decodeUnknownSync(Event, {
            onExcessProperty: "error",
            errors: "all",
        })(value);
    } catch (error) {
        if (!Schema.isSchemaError(error)) throw error;

        throw new Problem(
            `${mistakesText(
                "The event",
                configMistakes(error.issue, undefined, [], {
                    name: "the event",
                    part: "field",
                })
            )}\nIts fields: ${EVENT_FIELDS}.`,
            { cause: error }
        );
    }
};

/** The row of a sample event that names none: the one row of the Source's admission table, or `events`. */
const rowOf = (policy: PolicyConfig, source: string): string => {
    const rows = Object.keys(policy.sources[source]?.admission ?? {});

    return rows.length === 1 ? (rows[0] ?? "events") : "events";
};

/** The event as a Trigger: only the facts the gate and the rules read are a person's; the rest is fixed. */
export const sampleTrigger = (
    policy: PolicyConfig,
    source: string,
    event: typeof Event.Type
): Trigger => {
    const person = event.person === true;

    const base: Trigger = {
        id: "sample",
        source,
        threads: [`${source}:sample`],
        actor: { source, id: event.sender ?? "", human: person },
        scope: { row: event.row ?? rowOf(policy, source), observed: true },
        text: event.text ?? "",
        channels: [],
        at: new Date(0).toISOString(),
    };

    const addressed: Trigger =
        event.addressed === true ? { ...base, addressed: "mention" } : base;

    const signalled: Trigger =
        event.signal === undefined
            ? addressed
            : { ...addressed, signal: event.signal };

    return event.meta === undefined
        ? signalled
        : { ...signalled, meta: event.meta };
};

const eventLine = (trigger: Trigger): string => {
    const sender =
        trigger.actor.id === ""
            ? "no sender"
            : `sender ${trigger.actor.id} (${trigger.actor.human ? "a person" : "a machine"})`;

    const meta = Object.entries(trigger.meta ?? {}).map(
        ([key, value]) => `${key} ${value}`
    );

    return `Event on ${trigger.source}: row ${trigger.scope.row}, ${sender}, ${trigger.addressed === undefined ? "not addressed to haumea" : "addressed to haumea"}, ${trigger.signal === undefined ? "no signal" : `signal ${trigger.signal}`}${meta.length === 0 ? "" : `, ${meta.join(", ")}`}.`;
};

/** The sample check as the lines a person reads. */
export const sampleText = (
    trigger: Trigger,
    policy: PolicyConfig,
    check: SampleCheck
): string =>
    [
        eventLine(trigger),
        `Mode: ${policy.mode}.`,
        `Gate: ${check.gate.said}`,
        ...(check.rules.length === 0
            ? ["Rules: none."]
            : [
                  "Rules:",
                  ...check.rules.map((rule) => `  ${rule.id}: ${rule.said}`),
              ]),
        `Result: ${check.said}`,
        "Nothing was run and nothing was stored.",
    ].join("\n");

/** Say what the Policy in force would decide for one event of a Source. */
export const sampleCommand = async (
    context: Context,
    words: ReadonlyArray<string>
): Promise<void> => {
    const { rest } = parse(words);
    const [source, json, ...more] = rest;

    if (source === undefined || json === undefined || more.length > 0)
        throw usageProblem(["policy", "rule", "test", ...rest]);

    const sources = Object.keys(fieldsAt(setupOf(context), "sources"));

    if (!sources.includes(source))
        throw new Problem(
            `No Source ${source}. The Sources: ${sources.join(", ") || "none"}.`
        );

    const { policy } = await Effect.runPromise(policyOf(context));
    const trigger = sampleTrigger(policy, source, eventOf(json));

    context.say(sampleText(trigger, policy, sampleCheck(policy, trigger)));
};
