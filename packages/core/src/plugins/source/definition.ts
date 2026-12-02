// Owns the simple Source contract as the host holds it: the fields of `haumea.source({ ... })` with their Effects
// bound to the plugin's host (`declared/parts.ts` declares them), the message that `send` gets and what it may
// answer, and the check of a definition when the plugin loads.
import { Duration, Option, Predicate, Schema } from "effect";
import type { SourceKind } from "../../sources/kind.ts";
import type { Work } from "../work.ts";
import { STRICT } from "../fault.ts";
import { fieldFault } from "./fault.ts";
import type { PluginEvent, ReceiveAnswers } from "./event.ts";
import type { PluginRequest, Verify } from "./verify.ts";

/** A message for `send`: where it goes, and what it is. */
export interface PluginMessage {
    readonly id: string;
    /** The conversation: the `replyTo` of the event that started the work, or its `thread`. */
    readonly address: string;
    /** The text. The host has already cut or divided it to the kind's `maxChars`. */
    readonly text: string;
    /**
     * Why haumea sends it: `acknowledgement` (work started), `result` (the answer), `attention` (a person must
     * look) or `approval` (a tool call waits for Approve or Deny).
     */
    readonly purpose: "acknowledgement" | "result" | "attention" | "approval";
    /**
     * Set when the message asks for an approval. A kind with `buttons: true` draws Approve and Deny for it, and
     * gives `id` back in `receive` as `{ approval: { id, verdict }, actor, thread }`. `tool` is the tool the call
     * would run and `summary` its arguments in a few words (`service=checkout`, empty for none): a card can show
     * them as a title and a line. `text` holds the same as one sentence. A message that haumea stored before it
     * recorded them has neither.
     */
    readonly approval?: {
        readonly id: string;
        readonly tool?: string;
        readonly summary?: string;
    };
    /** The same for every attempt of this message. Give it to a provider that removes duplicates by a key. */
    readonly idempotencyKey: string;
}

/** What `send` answers for a failure that no later attempt can repair, such as a deleted channel. */
export interface SendRefusal {
    readonly retry: false;
    /** What the provider said. The operator reads it in the outbox. */
    readonly reason: string;
}

/** The rows of the admission table that a kind produces, and whether it receives every message of each. */
export type SourceRows = Readonly<
    Record<string, { readonly observed: boolean }>
>;

/** The HTTP methods a simple Source can receive on. */
export const ROUTE_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

/** Where a simple Source receives. */
export interface SourceRoute {
    /** The path. `<id>` stands for the instance's id. The default is `/sources/<id>`. */
    readonly path?: string;
    /** The default is `["POST"]`. */
    readonly methods?: ReadonlyArray<(typeof ROUTE_METHODS)[number]>;
}

/** One turn of a poll: what is new, and the cursor that the next turn starts from. */
export interface PollTurn {
    /** What the turn found: an event, another answer of `receive`, a list of them, or nothing. */
    readonly events?: ReceiveAnswers;
    /** Where the next turn starts, such as the id of the last item read. Left out: the cursor stays. */
    readonly cursor?: Schema.Json;
}

/** A poll turn that ran, with the work that keeps its cursor once every event of it is stored. */
export interface PolledTurn {
    readonly events: ReceiveAnswers;
    readonly commit: Work<void>;
}

/** A poll as the host runs it: how often, and one turn for an instance. */
export interface BoundPoll<S> {
    /** The time between two turns, such as `"30 seconds"`. */
    readonly every: Duration.Input;
    readonly turn: (instance: string, settings: S) => Work<PolledTurn>;
}

/** A simple Source with its Effects bound to the plugin's host. */
export interface SimpleSource<S> {
    readonly kind: string;
    readonly description: string;
    /** Starting settings and Policy for the operator. */
    readonly setup?: SourceKind["setup"];
    /** The form of the settings of an instance (`haumea.Schema`), or `haumea.anySettings`. */
    readonly settings: Schema.Codec<S, Schema.Json>;
    /** The shared secret a request must send in the header `x-haumea-token`. Needed with `receive`, unless `verify`. */
    readonly secret?: (settings: S) => string;
    /** The provider's own authentication, in place of `secret`: `haumea.hmac({ ... })` or a function. */
    readonly verify?: Verify<S>;
    /** Translate a request into what haumea does with it: an event, another answer, a list, or nothing to drop it. */
    readonly receive?: (
        body: Schema.Json | undefined,
        settings: S,
        request: PluginRequest
    ) => Work<ReceiveAnswers>;
    /** Ask the provider for what is new, at an interval, in place of or next to a route. */
    readonly poll?: BoundPoll<S>;
    /** Send a message. One that fails is tried again later, unless it answers `{ retry: false, reason }`. */
    readonly send?: (
        message: PluginMessage,
        settings: S
    ) => Work<void | SendRefusal>;
    /** True when `send` draws Approve and Deny for a message with `approval`. Else the host adds a text instruction. */
    readonly buttons?: boolean;
    /** The most characters of one message. The host divides a longer text before `send`. The default is 4000. */
    readonly maxChars?: number;
    /** The rows this kind produces. Without it, the kind listens to every row and observes each. */
    readonly rows?: SourceRows;
    /** The thread that a Ticket opened on this event owns: the Ticket then stays open until the thread closes. */
    readonly binds?: (event: PluginEvent) => string | undefined;
    /** Facts for the agents, such as what a thread of this Source is. */
    readonly notes?: string;
    readonly route?: SourceRoute;
}

const Callable = Schema.declare(Predicate.isFunction, {
    expected: "a function",
});

/** Whether a value is a time that a poll can wait between two turns. */
const isPositiveDuration = <Value>(
    value: Value
): value is Value & Duration.Input =>
    // SAFETY: the conversion answers nothing for a value that is no duration, which is the check.
    Option.match(Duration.fromInput(value as Duration.Input), {
        onNone: () => false,
        onSome: (duration) =>
            Duration.isFinite(duration) && Duration.toMillis(duration) > 0,
    });

/** The fields of a definition. It is strict: a new field of `SimpleSource` must be added here too. */
const Definition = Schema.Struct({
    kind: Schema.String,
    description: Schema.String,
    setup: Schema.optional(Callable),
    settings: Schema.declare(Schema.isSchema, {
        expected:
            "a Schema, such as haumea.Schema.Struct({ ... }) or haumea.anySettings",
    }),
    secret: Schema.optional(Callable),
    verify: Schema.optional(Callable),
    receive: Schema.optional(Callable),
    poll: Schema.optional(
        Schema.Struct({
            every: Schema.declare(isPositiveDuration, {
                expected: 'a duration above zero, such as "30 seconds"',
            }),
            turn: Callable,
        })
    ),
    send: Schema.optional(Callable),
    buttons: Schema.optional(Schema.Boolean),
    maxChars: Schema.optional(Schema.Int.check(Schema.isGreaterThan(0))),
    rows: Schema.optional(
        Schema.Record(
            Schema.String,
            Schema.Struct({ observed: Schema.Boolean })
        )
    ),
    binds: Schema.optional(Callable),
    notes: Schema.optional(Schema.String),
    route: Schema.optional(
        Schema.Struct({
            path: Schema.optional(Schema.String),
            methods: Schema.optional(
                Schema.NonEmptyArray(Schema.Literals(ROUTE_METHODS))
            ),
        })
    ),
});

/** Why the parts of a definition cannot work together, or nothing. */
const togetherFault = <S>(source: SimpleSource<S>): string | undefined => {
    if (source.buttons === true && source.send === undefined)
        return "`buttons` is true and there is no `send`. Buttons are drawn by `send`: add it, or remove `buttons`.";

    if (
        source.binds !== undefined &&
        source.receive === undefined &&
        source.poll === undefined
    )
        return "`binds` is given and there is no `receive` and no `poll`. A kind binds the thread of an event it received.";

    return source.rows !== undefined && Object.keys(source.rows).length === 0
        ? "`rows` is empty. Name each row the kind produces, such as rows: { channels: { observed: true } }, or remove `rows`."
        : undefined;
};

/**
 * Check a definition before any of it is used: a plugin is often plain JavaScript that no compiler read. A wrong
 * or misspelled field throws a sentence that names the field and the fields that exist.
 */
export const checkedSource = <S>(source: SimpleSource<S>): SimpleSource<S> => {
    const checked = Schema.decodeUnknownResult(Definition, STRICT)(source);

    const fault =
        checked._tag === "Failure"
            ? fieldFault(checked.failure, source)
            : togetherFault(source);

    if (fault !== undefined)
        throw new Error(
            `The Source kind ${Predicate.hasProperty(source, "kind") && typeof source.kind === "string" ? `"${source.kind}" ` : ""}of \`haumea.source({ ... })\` cannot be used: ${fault}`
        );

    return source;
};
