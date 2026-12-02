// Owns the confinement of a Source kind of the full contract (`haumea.defineSource`, or an object with `load`).
// Such a kind is a plugin's own object, and so is every instance it loads: its `routes`, `run`, `poll` and
// `channel` are Effects of the plugin, its `scope` and `binds` plain functions of the plugin. The host reads the
// kind and each instance one time, in the plugin's own fiber, and builds an instance of its own whose every part
// runs through the plugin's host. On top of what every part of a plugin gets, a full Source gets exactly this:
//
// - `Inbox`, of this one instance: it admits events of its own Source id and reports its Threads. The admission
//   itself runs on a fiber of the host; the Source holds no handle on the Engine or the state.
// - `HttpRouter`, of its own routes: a router of the plugin's own that the host's router calls for the paths the
//   Source added. A middleware of the Source wraps only the Source's own routes.
// - In a route: the request (`HttpServerRequest`, its parsed search parameters and its route parameters).
//
// The four kinds that ship (`sources/`) are built with this same list.
import { Cause, Context, Effect, Layer, Predicate, Stream } from "effect";
import {
    Cookies,
    Headers,
    HttpRouter,
    HttpServerError,
    HttpServerRequest,
    HttpServerResponse,
} from "effect/http";
import { ChannelError, type OutboundMessage } from "../../core/ports.ts";
import { Inbox } from "../../sources/inbox.ts";
import {
    defineSource,
    type LoadedSource,
    type Sender,
    SourceError,
    type SourceKind,
} from "../../sources/kind.ts";
import { asked } from "../work.ts";
import { apart } from "./apart.ts";
import { type PluginHost, pluginHost } from "./host.ts";
import { hostError, owned, plain } from "./plain.ts";
import { confinedSetup } from "./setup.ts";

/** The text of what a plugin failed with, read in the plugin's own fiber. */
const failureText = <Failure>(failure: Failure): string => {
    const copy = owned(failure);

    if (copy instanceof Error) return copy.message || copy.name;

    return Predicate.isString(copy) ? copy : (JSON.stringify(copy) ?? "");
};

/** A failure of a Source's part as the host's own `SourceError`, with the plugin's words. */
const sourceError =
    (id: string) =>
    <Failure>(failure: Failure): SourceError =>
        hostError(
            new SourceError({ source: id, message: failureText(failure) })
        );

/** A defect with the host's own sentence about what a kind answered. */
const refused = (sentence: string) =>
    Effect.die(hostError(new TypeError(sentence)));

// The Inbox of one instance.

/**
 * The Inbox as one Source instance gets it. An event of another Source's id is refused: the Policy reads the
 * Source of an event, so a Source that named another one would borrow its rows and its senders. Each call runs
 * the host's own admission on a fiber of the host (`back`), and never on the plugin's fiber.
 */
const ownInbox = (
    inbox: Inbox["Service"],
    id: string,
    back: <A>(work: Effect.Effect<A>) => Effect.Effect<A>
): Inbox["Service"] => ({
    admit: (given) =>
        Effect.suspend(() => {
            const trigger = plain(given);

            return Predicate.isObject(trigger) && trigger.source === id
                ? back(inbox.admit(trigger))
                : refused(
                      `The Source ${id} admitted an event of another Source. A Source admits its own events only: the \`source\` of each event must be "${id}".`
                  );
        }),
    threadClosed: (threadKey, outcome, at) =>
        back(
            inbox.threadClosed(
                String(threadKey),
                outcome === "merged" ? "merged" : "closed",
                String(at)
            )
        ),
    threadReopened: (threadKey) =>
        back(inbox.threadReopened(String(threadKey))),
});

/** The Inbox of an instance as a context for its parts, made on the host's fiber that has the real one. */
const inboxOf = (id: string) =>
    Effect.contextWith((host: Context.Context<Inbox>) =>
        Effect.succeed(
            Context.make(
                Inbox,
                ownInbox(Context.get(host, Inbox), id, (work) =>
                    apart(host, work)
                )
            )
        )
    );

// The routes of one instance.

/** A response of a plugin's route as a response of the host: its status, headers, cookies and bytes, copied. */
const ownResponse = (
    id: string,
    response: HttpServerResponse.HttpServerResponse
) =>
    Effect.gen(function* () {
        if (!HttpServerResponse.isHttpServerResponse(response))
            return yield* refused(
                `A route of the Source ${id} answered no response. A route answers an HttpServerResponse.`
            );

        const { body } = response;

        const options = {
            status: Number(response.status),
            statusText:
                response.statusText === undefined
                    ? undefined
                    : String(response.statusText),
            headers: Headers.fromInput({ ...response.headers }),
            cookies: Cookies.fromSetCookie(
                Cookies.toSetCookieHeaders(response.cookies)
            ),
        };

        if (body._tag === "Empty") return HttpServerResponse.empty(options);

        const typed = {
            ...options,
            contentType:
                body.contentType === undefined
                    ? undefined
                    : String(body.contentType),
        };

        // A stream is read to its end here, in the plugin's own fiber: the host's server sends bytes, and runs no
        // stream of a plugin.
        if (body._tag === "Stream")
            return HttpServerResponse.uint8Array(
                Buffer.concat(
                    yield* Stream.runCollect(body.stream).pipe(
                        Effect.mapError(
                            (failure) => new Error(failureText(failure))
                        ),
                        Effect.orDie
                    )
                ),
                typed
            );

        if (body._tag === "Uint8Array")
            return HttpServerResponse.uint8Array(
                Uint8Array.from(body.body),
                typed
            );

        if (body._tag === "FormData") {
            const sent = new Response(body.formData);
            const bytes = yield* Effect.promise(() => sent.arrayBuffer());

            return HttpServerResponse.uint8Array(new Uint8Array(bytes), {
                ...options,
                contentType: sent.headers.get("content-type") ?? undefined,
            });
        }

        const raw: unknown = body.body;

        if (Predicate.isString(raw)) return HttpServerResponse.text(raw, typed);

        return raw instanceof Uint8Array
            ? HttpServerResponse.uint8Array(Uint8Array.from(raw), typed)
            : yield* refused(
                  `A route of the Source ${id} answered a raw body that haumea cannot copy. Answer a text, JSON, bytes or a stream of bytes.`
              );
    });

/**
 * The router that the routes of one instance are built with. It is a router of the plugin's own (`inner`): the
 * routes, the prefixes and the middleware of the Source live there. For each path the Source adds, the host's
 * router (`real`) gets one route to `front`, the host's own handler, which runs the plugin's router confined.
 */
const ownRouter = (
    inner: HttpRouter.HttpRouter,
    real: HttpRouter.HttpRouter,
    front: Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        never,
        HttpServerRequest.HttpServerRequest
    >,
    mirrored: Set<string>,
    prefix = ""
): HttpRouter.HttpRouter => {
    const full = (path: HttpRouter.PathInput): HttpRouter.PathInput =>
        // SAFETY: a prefixed path of the router is a path of the router.
        prefix === ""
            ? path
            : (HttpRouter.prefixPath(path, prefix) as HttpRouter.PathInput);

    const mirror = (
        method: HttpRouter.Route["method"],
        path: HttpRouter.PathInput,
        uninterruptible: boolean
    ) =>
        Effect.suspend(() => {
            const key = `${method} ${path}`;

            if (mirrored.has(key)) return Effect.void;

            mirrored.add(key);

            // Added with a context that holds nothing: a middleware of the plugin wraps the plugin's handler
            // inside its own router, and never the host's handler.
            return Effect.updateContext(
                real.addAll([
                    HttpRouter.route(method, path, front, { uninterruptible }),
                ]),
                () => Context.empty()
            );
        });

    // SAFETY: the two functions below add the route to the plugin's own router, which keeps what the route
    // requires; the host's router gets only the host's handler, which requires the request alone.
    const add: HttpRouter.HttpRouter["add"] = (
        method,
        path,
        handler,
        options
    ) =>
        Effect.andThen(
            inner.add(method, path, handler, options),
            mirror(method, full(path), options?.uninterruptible === true)
        ) as never;

    // SAFETY: as `add` above: the plugin's own router keeps what the routes require.
    const addAll: HttpRouter.HttpRouter["addAll"] = (routes) =>
        Effect.andThen(
            inner.addAll(routes),
            Effect.forEach(
                routes,
                (route) =>
                    mirror(
                        route.method,
                        full(route.path),
                        route.uninterruptible
                    ),
                { discard: true }
            )
        ) as never;

    return HttpRouter.HttpRouter.of({
        ...inner,
        prefixed: (more) =>
            ownRouter(
                inner.prefixed(more),
                real,
                front,
                mirrored,
                prefix === "" ? more : HttpRouter.prefixPath(more, prefix)
            ),
        add,
        addAll,
    });
};

/** The routes of an instance as a Layer of the host: the plugin's Layer is built confined, with its own router. */
const routesOf = (
    host: PluginHost,
    id: string,
    routes: Layer.Layer<never, unknown, unknown>
): NonNullable<LoadedSource["routes"]> =>
    Layer.effectDiscard(
        Effect.gen(function* () {
            const real = yield* HttpRouter.HttpRouter;
            const inbox = yield* inboxOf(id);

            // The plugin's own router, made here: the host's handler below is the only way into it.
            const inner = yield* HttpRouter.make;

            const front = Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;

                return yield* host.run(
                    `source.${id}.route`,
                    { instance: id },
                    Context.add(
                        inbox,
                        HttpServerRequest.HttpServerRequest,
                        request
                    ),
                    inner.asHttpEffect().pipe(
                        // What the route failed with becomes the response the server would have made of it,
                        // in the plugin's own fiber.
                        Effect.catchCause((cause) =>
                            Cause.hasInterruptsOnly(cause)
                                ? Effect.failCause(cause)
                                : Effect.map(
                                      HttpServerError.causeResponse(cause),
                                      ([response]) => response
                                  ).pipe(
                                      Effect.tap((response) =>
                                          response.status >= 500
                                              ? Effect.logWarning(
                                                    `A route of the Source ${id} failed: ${failureText(Cause.squash(cause))}`
                                                )
                                              : Effect.void
                                      )
                                  )
                        ),
                        Effect.flatMap((response) => ownResponse(id, response))
                    ),
                    { ownAnswer: true }
                );
            }).pipe(
                Effect.catchCause((cause) =>
                    Cause.hasInterruptsOnly(cause)
                        ? Effect.interrupt
                        : Effect.as(
                              Effect.logWarning(
                                  `A route of the Source ${id} failed.`,
                                  { error: failureText(Cause.squash(cause)) }
                              ),
                              HttpServerResponse.empty({ status: 500 })
                          )
                )
            );

            yield* host.held(
                `source.${id}.routes`,
                { instance: id },
                Context.add(
                    inbox,
                    HttpRouter.HttpRouter,
                    ownRouter(inner, real, front, new Set())
                ),
                Layer.build(routes).pipe(
                    Effect.asVoid,
                    Effect.mapError(sourceError(id))
                )
            );
        })
    );

// The sender of one instance.

const senderOf = (
    host: PluginHost,
    id: string,
    channel: Effect.Effect<unknown, unknown, unknown>
): NonNullable<LoadedSource["channel"]> =>
    host
        .held(
            `source.${id}.channel`,
            { instance: id },
            Context.empty(),
            Effect.gen(function* () {
                const sender = yield* Effect.mapError(channel, sourceError(id));

                if (
                    !Predicate.hasProperty(sender, "send") ||
                    !Predicate.isFunction(sender.send)
                )
                    return yield* refused(
                        `The channel of the Source ${id} answered no sender. A sender has \`send\`, \`buttons\` and \`maxChars\`.`
                    );

                const { send } = sender;

                return {
                    send: (message: OutboundMessage) =>
                        asked(`\`send\` of the Source ${id}`, () =>
                            // SAFETY: the check above found the function; its answer is checked by `asked`.
                            (
                                send as (
                                    this: typeof sender,
                                    message: OutboundMessage
                                ) => Effect.Effect<void, Error>
                            ).call(sender, plain(message))
                        ),
                    buttons:
                        Predicate.hasProperty(sender, "buttons") &&
                        sender.buttons === true,
                    maxChars:
                        Predicate.hasProperty(sender, "maxChars") &&
                        Predicate.isNumber(sender.maxChars)
                            ? sender.maxChars
                            : 0,
                };
            }),
            // The record above is the host's own; the function in it is called through the host, below.
            { ownAnswer: true }
        )
        .pipe(
            Effect.map((sender): Sender => ({
                buttons: sender.buttons,
                maxChars: sender.maxChars,
                send: (message) =>
                    host.run(
                        `source.${id}.send`,
                        { instance: id, message: message.id },
                        Context.empty(),
                        Effect.mapError(sender.send(message), (failure) =>
                            hostError(
                                new ChannelError({
                                    channel: message.channel,
                                    message: failureText(failure),
                                    off:
                                        Predicate.hasProperty(failure, "off") &&
                                        failure.off === true,
                                    rejected:
                                        Predicate.hasProperty(
                                            failure,
                                            "rejected"
                                        ) && failure.rejected === true,
                                })
                            )
                        )
                    ),
            }))
        );

// One instance.

/** The parts of an instance as its kind answered them, each read one time in the plugin's own fiber. */
interface Answered {
    readonly source: object;
    readonly route: unknown;
    readonly notes: unknown;
    readonly routes: unknown;
    readonly run: unknown;
    readonly poll: unknown;
    readonly channel: unknown;
    readonly scope: unknown;
    readonly binds: unknown;
}

const answeredOf = <Source extends object>(source: Source): Answered => {
    // SAFETY: the fields are read as unknown values, and each is checked before it is used.
    const given = source as Partial<Answered>;

    return {
        source,
        route: given.route,
        notes: given.notes,
        routes: given.routes,
        run: given.run,
        poll: given.poll,
        channel: given.channel,
        scope: given.scope,
        binds: given.binds,
    };
};

/** The instance of the host for what a kind answered: every part of it runs through the plugin's host. */
const instanceOf = (
    host: PluginHost,
    kind: string,
    id: string,
    answered: Answered
): LoadedSource => {
    const { source, scope, binds, routes, run, poll, channel } = answered;

    const base: LoadedSource = {
        id,
        kind,
        notes: Predicate.isString(answered.notes) ? answered.notes : "",
        scope: (row) => {
            const view = Predicate.isFunction(scope)
                ? host.sync(() => scope.call(source, row))
                : undefined;

            return {
                listened:
                    Predicate.hasProperty(view, "listened") &&
                    view.listened === true,
                observed:
                    Predicate.hasProperty(view, "observed") &&
                    view.observed === true,
            };
        },
    };

    const parts: Array<Partial<LoadedSource>> = [];

    if (Predicate.isString(answered.route))
        parts.push({ route: answered.route });

    if (Predicate.isFunction(binds))
        parts.push({
            binds: (trigger) => {
                const thread = host.sync(() =>
                    binds.call(source, plain(trigger))
                );

                return Predicate.isString(thread) ? thread : undefined;
            },
        });

    if (Layer.isLayer(routes))
        // SAFETY: the Layer is the plugin's; it is built with the services of a full Source and no others.
        parts.push({
            routes: routesOf(
                host,
                id,
                routes as Layer.Layer<never, unknown, unknown>
            ),
        });

    if (Effect.isEffect(run))
        parts.push({
            run: Effect.flatMap(inboxOf(id), (inbox) =>
                host.held(
                    `source.${id}.run`,
                    { instance: id },
                    inbox,
                    Effect.asVoid(run)
                )
            ).pipe(Effect.orDie),
        });

    if (Effect.isEffect(poll))
        parts.push({
            poll: Effect.flatMap(inboxOf(id), (inbox) =>
                host.run(
                    `source.${id}.poll`,
                    { instance: id },
                    inbox,
                    Effect.mapError(poll, failureText)
                )
            ).pipe(
                Effect.map((stored) =>
                    Predicate.isNumber(stored) ? stored : 0
                )
            ),
        });

    if (Effect.isEffect(channel))
        parts.push({ channel: senderOf(host, id, channel) });

    return Object.assign(base, ...parts);
};

// The kind.

/**
 * A Source kind of the full contract as the host holds it. The kind is read one time, here. `load` runs in the
 * plugin's own fiber, and so does every part of the instance it answers. A kind that has no function `load` is
 * kept as it is, so that the check of the parts refuses it with its own sentence.
 */
export const confinedKind = (
    given: SourceKind,
    host: PluginHost
): SourceKind => {
    if (!Predicate.isObject(given)) return given;

    const { kind, description, settingsSchema, setup, load } = given;

    if (!Predicate.isFunction(load)) return given;

    const name = String(kind);

    // The load acquires nothing: it is one step of the plugin's, which ends at once when the kind's load does
    // not wait, as `defineSource` makes it.
    const loaded: SourceKind["load"] = (id, settings) =>
        host
            .step(
                Effect.gen(function* () {
                    const source = yield* asked(
                        `\`load\` of the Source kind ${name}`,
                        () => load.call(given, id, settings)
                    ).pipe(Effect.mapError(sourceError(id)));

                    return Predicate.isObject(source)
                        ? answeredOf(source)
                        : yield* refused(
                              `\`load\` of the Source kind ${name} must succeed with the instance: { scope, notes, routes, run, channel }.`
                          );
                }),
                { ownAnswer: true }
            )
            .pipe(
                Effect.map((answered) => instanceOf(host, name, id, answered))
            );

    const confined: SourceKind = {
        kind,
        description,
        setup: Predicate.isFunction(setup)
            ? confinedSetup(host, (prefix) => setup.call(given, prefix))
            : setup,
        load: loaded,
    };

    return settingsSchema === undefined
        ? confined
        : { ...confined, settingsSchema: plain(settingsSchema) };
};

// The constructor of a plugin.

/** The kind as its author wrote it, behind each kind that `defineSource` of a plugin made. */
const written = new WeakMap<object, SourceKind>();

/**
 * `defineSource` as a plugin gets it (`haumea.defineSource`, and `defineSource` of `@haumea/core/plugin`): the kind,
 * confined from the start. Until a plugin answers it, it runs through a host of its own, so a test that loads it
 * directly runs it as haumea does; when `haumea.plugin` (or a plugin that answers the kind alone) binds it, the
 * kind the author wrote is confined again with that plugin's host (`unconfinedOf`).
 */
export const declareFullSource: typeof defineSource = (definition) => {
    const kind = defineSource(definition);
    const confined = confinedKind(kind, pluginHost());

    written.set(confined, kind);

    return confined;
};

/** The kind that `declareFullSource` confined, as its author wrote it, for the host of the plugin that answers it. */
export const unconfinedOf = <Kind extends object>(
    kind: Kind
): SourceKind | undefined => written.get(kind);
