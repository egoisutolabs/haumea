// Exercise a whole Source without starting the host: a request through its real routes against an in-memory
// Inbox, its sender as the host calls it, and the parts of a loaded instance as plain values and functions.
import {
    Cause,
    Context,
    Effect,
    Layer,
    Logger,
    Option,
    Scope,
    type Schema,
} from "effect";
import { FetchHttpClient, HttpClient, HttpRouter } from "effect/http";
import { messageParts, partId } from "../../core/message-parts.ts";
import type { ActorRef } from "../../core/models/refs.ts";
import type { Trigger } from "../../core/models/trigger.ts";
import type { OutboundMessage } from "../../core/ports.ts";
import { collectingInbox, type ThreadClose } from "../../sources/inbox.ts";
import type { ScopeView, SourceKind } from "../../sources/kind.ts";
import { forSender } from "../../sources/registry.ts";

type Settings = Readonly<Record<string, Schema.Json>>;

/**
 * Run with the caller's HTTP client when it has one, such as a test's fake, and with `fetch` as Effect's platform
 * wraps it when it has none: what a Source's `send` and an Effect `receive` reach the provider through.
 */
const withClient = <A, E>(
    work: Effect.Effect<A, E, HttpClient.HttpClient>
): Effect.Effect<A, E> =>
    Effect.flatMap(Effect.serviceOption(HttpClient.HttpClient), (client) =>
        Option.isSome(client)
            ? Effect.provideService(work, HttpClient.HttpClient, client.value)
            : Effect.provide(work, FetchHttpClient.layer)
    );

const asError = <Failure>(error: Failure): Error =>
    error instanceof Error ? error : new Error(String(error));

// A request through the routes.

/** Request details. The default route is the instance's own. No header is added for authentication. */
export interface SourceRequest {
    /** The instance id. The default is `test`. */
    readonly id?: string;
    /** The path, with a query when the test needs one. The default is the instance's route. */
    readonly path?: string;
    /** The default is `POST`. */
    readonly method?: string;
    /** Sent as given. Only `content-type: application/json` is added, when no content type is given. */
    readonly headers?: Readonly<Record<string, string>>;
    /**
     * The exact body text, in place of `JSON.stringify(body)`. Use it for a signature over exact bytes, or for a
     * body that is not JSON.
     */
    readonly rawBody?: string;
}

/** A person's answer to an approval that the Source admitted. */
export interface SourceApproval {
    readonly id: string;
    readonly verdict: "approve" | "deny";
    readonly actor: ActorRef;
}

/** What the route answered, and what it put in the test Inbox. */
export interface SourceResponse {
    readonly status: number;
    /** The answer's body: JSON when it is JSON, else its text. Nothing for an empty body. */
    readonly body: Schema.Json | undefined;
    /** The answer's headers, with lower-case names. */
    readonly headers: Readonly<Record<string, string>>;
    /** Every Trigger the route admitted. An approval answer is one of them, and is in `approvals` too. */
    readonly admitted: ReadonlyArray<Trigger>;
    /** The Threads the route reported closed. */
    readonly closed: ReadonlyArray<ThreadClose>;
    /** The Thread keys the route reported open again. */
    readonly reopened: ReadonlyArray<string>;
    readonly approvals: ReadonlyArray<SourceApproval>;
    /**
     * What the host wrote to its log about this request, as warnings: a `verify` that threw, and an answer of
     * `receive` that haumea cannot use (it names the field and the fields that exist). A request that worked has
     * none, so `assert.deepEqual(result.warnings, [])` catches a mistake of the kind that a status alone hides.
     */
    readonly warnings: ReadonlyArray<string>;
}

const answerBody = async (
    response: Response
): Promise<Schema.Json | undefined> => {
    const text = await response.text();

    if (text === "") return undefined;

    try {
        // SAFETY: `JSON.parse` answers a JSON value or throws.
        return JSON.parse(text) as Schema.Json;
    } catch {
        return text;
    }
};

/**
 * Send one request to a Source's real routes, as an Effect in the caller's fiber. No listener, store, or
 * background intake starts. `body` is sent as JSON; give `request.rawBody` to send exact text. The Inbox only
 * collects: it stores nothing and removes no duplicate. The route runs with the caller's services: its Clock (a
 * test's `TestClock` is the time of the route and of the event) and its HTTP client when it has one, else `fetch`.
 */
export const sourcePosted = (
    kind: SourceKind,
    settings: Settings,
    body?: Schema.Json,
    request: SourceRequest = {}
): Effect.Effect<SourceResponse, Error> =>
    Effect.gen(function* () {
        const id = request.id ?? "test";
        const loaded = yield* Effect.mapError(kind.load(id, settings), asError);

        if (loaded.routes === undefined)
            return yield* Effect.fail(new Error(`Source ${id} has no routes.`));

        const admitted: Array<Trigger> = [];
        const closed: Array<ThreadClose> = [];
        const reopened: Array<string> = [];
        const warnings: Array<string> = [];

        // The host's log lines of the request are kept for the test, in place of the console.
        const kept = Logger.make<unknown, void>(({ message, logLevel }) => {
            if (logLevel === "Warn" || logLevel === "Error")
                warnings.push([message].flat().map(String).join(" "));
        });

        // What the caller's fiber has, without its scope: the route has a scope of its own.
        const caller = Context.omit(Scope.Scope)(
            yield* Effect.context<never>()
        );

        // The caller's HTTP client when it has one, such as a test's fake, else `fetch`.
        const client = Option.match(
            Context.getOption(caller, HttpClient.HttpClient),
            {
                onNone: () => FetchHttpClient.layer,
                onSome: (given) => Layer.succeed(HttpClient.HttpClient, given),
            }
        );

        const { handler, dispose } = HttpRouter.toWebHandler(
            loaded.routes.pipe(
                Layer.provide(
                    Layer.mergeAll(
                        collectingInbox(admitted, closed, reopened),
                        client
                    )
                ),
                Layer.provideMerge(Logger.layer([kept])),
                Layer.provideMerge(Layer.succeedContext(caller))
            ),
            { disableLogger: true }
        );

        const headers = new Headers(request.headers);
        const method = request.method ?? "POST";

        if (!headers.has("content-type"))
            headers.set("content-type", "application/json");

        const ask = async () => {
            const response = await handler(
                new Request(
                    new URL(
                        request.path ?? loaded.route ?? `/sources/${id}`,
                        "http://haumea.test"
                    ),
                    // A GET has no body.
                    method === "GET" || method === "HEAD"
                        ? { method, headers }
                        : {
                              method,
                              headers,
                              body: request.rawBody ?? JSON.stringify(body),
                          }
                )
            );

            return {
                status: response.status,
                body: await answerBody(response),
                headers: Object.fromEntries(response.headers),
            };
        };

        const answer = yield* Effect.tryPromise({
            try: ask,
            catch: asError,
        }).pipe(Effect.ensuring(Effect.promise(() => dispose())));

        return {
            ...answer,
            admitted,
            closed,
            reopened,
            warnings,
            approvals: admitted.flatMap((trigger) =>
                trigger.approval === undefined
                    ? []
                    : [
                          {
                              id: trigger.approval.approvalId,
                              verdict: trigger.approval.verdict,
                              actor: trigger.actor,
                          },
                      ]
            ),
        };
    });

// The sender, called as the host calls it.

/**
 * The result of one delivery. A failure does not prove that the provider received nothing. `retry: false` is a
 * refusal: the outbox would park the message with `error` as its reason and not try it again by itself.
 */
export type SendResult =
    | { readonly success: true }
    | {
          readonly success: false;
          readonly error: string;
          readonly retry?: false;
      };

/**
 * Send one message through the real sender, as the host gives it, as an Effect in the caller's fiber: a text
 * longer than the kind's `maxChars` goes out in parts, and an approval gets the text instruction on a channel
 * without buttons. Each part is tried one time: this helper does not run the durable outbox or its retries. The
 * sender uses the caller's HTTP client when it has one, such as a test's fake, else `fetch`. A secret of the
 * plugin is removed from `error` only when the plugin was loaded with it: `loadPlugin(file, { secrets })`.
 */
export const sourceSent = (
    kind: SourceKind,
    settings: Settings,
    message: OutboundMessage
): Effect.Effect<SendResult> => {
    const sent = Effect.gen(function* () {
        const loaded = yield* kind.load(message.channel.source, settings);

        if (loaded.channel === undefined)
            throw new Error(`Source ${loaded.id} has no sender.`);

        const sender = yield* loaded.channel;

        const parts =
            message.purpose === "approval"
                ? [message.text]
                : messageParts(message.text, sender.maxChars);

        for (const [index, text] of parts.entries())
            yield* sender.send(
                forSender(
                    { ...message, id: partId(message.id, index), text },
                    sender
                )
            );

        const done: SendResult = { success: true };

        return done;
    }).pipe(
        Effect.catchTag("ChannelError", (error) => {
            // The sentence the kind gave, as the health board and the dashboard show it: no class name.
            const failed = { success: false, error: error.message };

            return Effect.succeed<SendResult>(
                error.rejected === true
                    ? { ...failed, success: false, retry: false }
                    : { ...failed, success: false }
            );
        }),
        Effect.scoped
    );

    // Settings the kind refuses, a missing sender and a sender that threw are a delivery that failed.
    return withClient(sent).pipe(
        Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.succeed<SendResult>({
                      success: false,
                      error: asError(Cause.squash(cause)).message,
                  })
        )
    );
};

// The parts of a loaded instance.

/** One loaded instance, as plain values and functions for a test. */
export interface SourceInstanceView {
    readonly id: string;
    readonly kind: string;
    /** The path the instance receives on. Nothing for a kind that does not receive over HTTP. */
    readonly route: string | undefined;
    /** The facts the agents get about the instance. */
    readonly notes: string;
    /** Whether the sender draws Approve and Deny. `false` for a kind that does not send. */
    readonly buttons: boolean;
    /** The most characters of one message. Nothing for a kind that does not send. */
    readonly maxChars: number | undefined;
    /** Whether the instance listens to a row of the admission table, and receives every message of it. */
    readonly scope: (row: string) => ScopeView;
    /** The Thread key that a Ticket opened on this Trigger owns, or nothing. */
    readonly binds: (trigger: Trigger) => string | undefined;
}

/**
 * Load one instance of a kind, as the host does at its start, and answer its parts, as an Effect in the caller's
 * fiber. Settings that the kind refuses fail with the message the operator would read. The default id is `test`.
 */
export const sourceInstanceOf = (
    kind: SourceKind,
    settings: Settings,
    id = "test"
): Effect.Effect<SourceInstanceView, Error> =>
    Effect.mapError(
        Effect.gen(function* () {
            const loaded = yield* kind.load(id, settings);

            const sender =
                loaded.channel === undefined
                    ? undefined
                    : yield* loaded.channel;

            return {
                id: loaded.id,
                kind: loaded.kind,
                route:
                    loaded.route ??
                    (loaded.routes === undefined
                        ? undefined
                        : `/sources/${id}`),
                notes: loaded.notes,
                buttons: sender?.buttons ?? false,
                maxChars: sender?.maxChars,
                scope: loaded.scope,
                binds: (trigger: Trigger) => loaded.binds?.(trigger),
            };
        }).pipe(Effect.scoped, withClient),
        asError
    );

// One turn of a poll.

/** What one turn of a poll put in the test Inbox. */
export interface PollResult {
    /** How many answers the turn stored: events, and Threads reported closed or open again. */
    readonly stored: number;
    readonly admitted: ReadonlyArray<Trigger>;
    readonly closed: ReadonlyArray<ThreadClose>;
    readonly reopened: ReadonlyArray<string>;
}

/**
 * Run one turn of a Source's `poll`, as the host does at each interval: the turn reads its cursor from the
 * plugin's data, asks the provider, stores every answer, and then keeps the new cursor. A second call is the next
 * turn, from that cursor. A turn that fails, or answers what haumea cannot use, is the Effect's failure, with the
 * sentence the host would log; its cursor stays. The Inbox only collects: it removes no duplicate.
 */
export const sourcePolled = (
    kind: SourceKind,
    settings: Settings,
    id = "test"
): Effect.Effect<PollResult, Error> =>
    Effect.gen(function* () {
        const loaded = yield* Effect.mapError(kind.load(id, settings), asError);

        if (loaded.poll === undefined)
            return yield* Effect.fail(
                new Error(
                    `Source ${id} does not poll. A kind polls when \`haumea.source\` has \`poll: { every, run }\`.`
                )
            );

        const admitted: Array<Trigger> = [];
        const closed: Array<ThreadClose> = [];
        const reopened: Array<string> = [];

        const stored = yield* loaded.poll.pipe(
            Effect.provide(collectingInbox(admitted, closed, reopened)),
            withClient,
            Effect.mapError(asError)
        );

        return { stored, admitted, closed, reopened };
    });
