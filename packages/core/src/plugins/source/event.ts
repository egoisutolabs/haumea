// Owns what the `receive` of a plain-function Source may answer: an event, an answer to the sender, a thread that
// closed or came back, a person's click on an approval button, or a list of these. It checks each answer and
// translates it into the host's words: a Trigger carries the instance's id on every part that names a Source.
import { Predicate, Result, Schema } from "effect";
import { Signal, type Trigger } from "../../core/models/trigger.ts";
import { STRICT } from "../fault.ts";
import { fieldFault } from "./fault.ts";

const Actor = Schema.Struct({
    id: Schema.String,
    name: Schema.optional(Schema.String),
    human: Schema.optional(Schema.Boolean),
});

/** One event as a plugin gives it. The host adds the Source's own id to it: a plugin cannot speak for another. */
export const PluginEvent = Schema.Struct({
    /** The event's own id, for a second copy to have no effect. The default is a hash of the body. */
    id: Schema.optional(Schema.String),
    /** The conversation or object the event belongs to, such as a channel or a monitor. */
    thread: Schema.String,
    text: Schema.String,
    /**
     * Who sent it. No actor: a machine without a name. A person's `id` is what the Policy's allowed list names; the
     * `id` of a machine (`human: false`) is what its bots list names.
     */
    actor: Schema.optional(Actor),
    /** Set when a person addressed haumea. */
    addressed: Schema.optional(Schema.Literals(["mention", "direct"])),
    /** The admission-table row. The default is `events`. */
    row: Schema.optional(Schema.String),
    /**
     * Whether the Source receives every message of this row, or only what is sent to it. The default is what the
     * kind's `rows` say for the row; without `rows`, an event that is not addressed counts as observed.
     */
    observed: Schema.optional(Schema.Boolean),
    signal: Schema.optional(Signal),
    meta: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    /** Where the answer goes, as an address `send` understands. The default is the thread. */
    replyTo: Schema.optional(Schema.String),
});

/** A decoded event from a plugin. */
export type PluginEvent = typeof PluginEvent.Type;

/** An answer to the sender itself, such as a provider's URL-verification challenge. Nothing is admitted for it. */
export const PluginRespond = Schema.Struct({
    respond: Schema.Struct({
        status: Schema.Int.check(
            Schema.isBetween({ minimum: 100, maximum: 599 })
        ),
        /** A text is sent as it is. Any other JSON value is sent as JSON. */
        body: Schema.optional(Schema.Json),
        headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
    }),
});

export type PluginRespond = typeof PluginRespond.Type;

/** A thread ended, such as an archived conversation. A Ticket that owns the thread (`binds`) can end then. */
export const PluginClosed = Schema.Struct({
    closed: Schema.String,
    /** `merged` is for a thread that ended with its work taken, such as a merged pull request. */
    outcome: Schema.optional(Schema.Literals(["closed", "merged"])),
});

export type PluginClosed = typeof PluginClosed.Type;

/** A thread that closed is open again. */
export const PluginReopened = Schema.Struct({ reopened: Schema.String });

export type PluginReopened = typeof PluginReopened.Type;

/** A person's click on Approve or Deny. The Engine accepts it only from an allowed person. */
export const PluginApproval = Schema.Struct({
    /** `id` is the `approval.id` of the message that showed the buttons. */
    approval: Schema.Struct({
        id: Schema.String,
        verdict: Schema.Literals(["approve", "deny"]),
    }),
    /** Who clicked. A person, unless `human` is false. */
    actor: Actor,
    /** The `address` of the message that showed the buttons: an answer counts only where it was asked. */
    thread: Schema.String,
    /** The click's own id, for a second copy to have no effect. The default is a hash of the body. */
    id: Schema.optional(Schema.String),
});

export type PluginApproval = typeof PluginApproval.Type;

/** One thing that `receive` answers. */
export type ReceiveAnswer =
    | PluginEvent
    | PluginRespond
    | PluginClosed
    | PluginReopened
    | PluginApproval;

/** What `receive` answers: one answer, a list of them, or nothing. */
export type ReceiveAnswers =
    | ReceiveAnswer
    | ReadonlyArray<ReceiveAnswer>
    | undefined;

/** A checked answer, by what it is. */
export type Received =
    | { readonly _tag: "event"; readonly value: PluginEvent }
    | { readonly _tag: "respond"; readonly value: PluginRespond["respond"] }
    | { readonly _tag: "closed"; readonly value: PluginClosed }
    | { readonly _tag: "reopened"; readonly value: PluginReopened }
    | { readonly _tag: "approval"; readonly value: PluginApproval };

const check =
    <A, T extends Received>(
        schema: Schema.Codec<A, unknown>,
        tagged: (value: A) => T
    ) =>
    (made: ReceiveAnswer): Result.Result<Received, string> => {
        const decoded = Schema.decodeUnknownResult(schema, STRICT)(made);

        return decoded._tag === "Success"
            ? Result.succeed(tagged(decoded.success))
            : Result.fail(fieldFault(decoded.failure, made));
    };

/** The forms an answer can have, by the field that only that form has. An answer with none of them is an event. */
const FORMS = {
    respond: check(PluginRespond, (value) => ({
        _tag: "respond",
        value: value.respond,
    })),
    closed: check(PluginClosed, (value) => ({ _tag: "closed", value })),
    reopened: check(PluginReopened, (value) => ({ _tag: "reopened", value })),
    approval: check(PluginApproval, (value) => ({ _tag: "approval", value })),
} as const;

const asEvent = check(PluginEvent, (value) => ({ _tag: "event", value }));

// The types say what an answer is; a plugin in plain JavaScript can answer anything, so each form is checked.
const checkOne = (made: ReceiveAnswer): Result.Result<Received, string> => {
    if (!Predicate.isObject(made))
        return Result.fail(
            "it is not an object. Answer an event ({ thread, text, ... }), { respond }, { closed }, { reopened }, { approval, actor, thread }, a list of these, or nothing."
        );

    for (const [field, form] of Object.entries(FORMS))
        if (field in made) return form(made);

    return asEvent(made);
};

/**
 * Check what `receive` answered. Nothing is an empty list; one answer is a list of one. A fault is one sentence
 * that names the place as the author wrote it, such as `[1].thread`.
 */
export const checkAnswers = (
    made: ReceiveAnswers
): Result.Result<ReadonlyArray<Received>, string> => {
    if (made === undefined || made === null) return Result.succeed([]);

    const list: ReadonlyArray<ReceiveAnswer> = Array.isArray(made)
        ? made
        : [made];

    const checked: Array<Received> = [];

    for (const [index, one] of list.entries()) {
        const result = checkOne(one);

        if (result._tag === "Failure")
            return Result.fail(
                Array.isArray(made)
                    ? `in answer [${index}], ${result.failure}`
                    : result.failure
            );

        checked.push(result.success);
    }

    return Result.succeed(checked);
};

/** What the host knows of a request when the plugin's answer does not say it. */
export interface EventDefaults {
    /** The id of an event without one: a hash of the body. */
    readonly id: string;
    readonly at: string;
    /** Whether the kind sends: an event of a kind without `send` has no conversation to answer in. */
    readonly answers: boolean;
    /** What the kind's `rows` say of the event's row, when the kind has rows. */
    readonly observed?: boolean | undefined;
}

/** The Trigger of a plugin's event, with the instance's id on every part that names a Source. */
export const eventTrigger = (
    event: PluginEvent,
    instance: string,
    fallback: EventDefaults
): Trigger => {
    const trigger: Trigger = {
        id: `${instance}:${event.id ?? fallback.id}`,
        source: instance,
        threads: [`${instance}:${event.thread}`],
        actor: {
            source: instance,
            id: event.actor?.id ?? "",
            human: event.actor?.human ?? false,
            name: event.actor?.name ?? event.actor?.id ?? instance,
        },
        scope: {
            row: event.row ?? "events",
            observed:
                event.observed ??
                fallback.observed ??
                event.addressed === undefined,
        },
        text: event.text,
        channels: fallback.answers
            ? [{ source: instance, address: event.replyTo ?? event.thread }]
            : [],
        at: fallback.at,
    };

    // Only the facts the event has are on the Trigger.
    return Object.assign(
        trigger,
        event.addressed !== undefined && { addressed: event.addressed },
        event.signal !== undefined && { signal: event.signal },
        event.meta !== undefined && { meta: event.meta }
    );
};

/**
 * The Trigger of a click on an approval button. It carries the answer and the conversation it came from; the
 * Engine checks that the person is allowed and that the approval was asked in that conversation.
 */
export const approvalTrigger = (
    click: PluginApproval,
    instance: string,
    fallback: Pick<EventDefaults, "id" | "at">
): Trigger => ({
    id: `${instance}:${click.id ?? fallback.id}`,
    source: instance,
    threads: [`${instance}:${click.thread}`],
    actor: {
        source: instance,
        id: click.actor.id,
        human: click.actor.human ?? true,
        name: click.actor.name ?? click.actor.id,
    },
    // A click that answers no waiting approval is an unaddressed message: the Policy ignores it.
    scope: { row: "events", observed: false },
    text: `${click.approval.verdict} ${click.approval.id}`,
    channels: [{ source: instance, address: click.thread }],
    approval: {
        approvalId: click.approval.id,
        verdict: click.approval.verdict,
    },
    at: fallback.at,
});

const unprefixed = (value: string, instance: string): string =>
    value.startsWith(`${instance}:`) ? value.slice(instance.length + 1) : value;

/** A Trigger of this instance in the plugin's words again, for `binds`: the ids without the instance's id. */
export const triggerEvent = (
    trigger: Trigger,
    instance: string
): PluginEvent => ({
    id: unprefixed(trigger.id, instance),
    thread: unprefixed(trigger.threads[0], instance),
    text: trigger.text,
    actor: {
        id: trigger.actor.id,
        human: trigger.actor.human,
        name: trigger.actor.name,
    },
    addressed: trigger.addressed,
    row: trigger.scope.row,
    observed: trigger.scope.observed,
    signal: trigger.signal,
    meta: trigger.meta,
    replyTo: trigger.channels[0]?.address,
});
