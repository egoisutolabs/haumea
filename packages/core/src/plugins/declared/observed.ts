// Owns what a plugin's Effect writes into the host's observability: its log lines, its spans and its console
// lines. A plugin's fiber gets the host's loggers, tracer, current span and console only behind these wrappers,
// which replace the plugin's secrets in every text before the host's own logger, tracer or console gets it: the
// message, the cause, the annotations and the log span labels of a line; the name, the attributes, the events and
// the links of a span; the arguments of a console call.
import {
    Cause,
    type Console,
    type Context,
    Logger,
    Option,
    Predicate,
    References,
    Tracer,
} from "effect";
import type { Redactor } from "../redact.ts";

/** A logged value after redaction: the value as it was, a text in its place, or a copy with redacted texts. */
type Logged<Value> = Value | string | object;

/** Every text of a value with the plugin's secrets replaced. An error and a cause become their text. */
export const redactLogged = <Value>(
    value: Value,
    redact: Redactor,
    depth = 0
): Logged<Value> => {
    if (Predicate.isString(value)) return redact(value);

    if (Cause.isCause(value)) return redact(Cause.pretty(value));

    if (value instanceof Error) return redact(String(value));

    if (depth > 8 || !Predicate.isObjectOrArray(value)) return value;

    if (Array.isArray(value))
        return value.map(<Item>(item: Item) =>
            redactLogged(item, redact, depth + 1)
        );

    return Object.fromEntries(
        Object.entries(value).map(([key, inner]) => [
            redact(key),
            redactLogged(inner, redact, depth + 1),
        ])
    );
};

// The log.

/**
 * A host logger as a plugin's Effect gets it: the same logger, after the plugin's secrets left the message, the
 * cause, the annotations and the labels of the log spans. `Effect.log*` of a plugin so lands in haumea's log as
 * every other text of it does.
 */
export const redactingLogger = (
    logger: Logger.Logger<unknown, unknown>,
    redact: Redactor
): Logger.Logger<unknown, unknown> =>
    Logger.make((options) => {
        const annotations = redactLogged(
            options.fiber.getRef(References.CurrentLogAnnotations),
            redact
        );

        const spans = options.fiber
            .getRef(References.CurrentLogSpans)
            .map(([label, start]): [string, number] => [redact(label), start]);

        // The logger reads the annotations and the log spans from the fiber: it gets a view with redacted ones.
        const fiber: typeof options.fiber = Object.create(options.fiber, {
            getRef: {
                value: <A>(reference: Context.Reference<A>) => {
                    if (reference.key === References.CurrentLogAnnotations.key)
                        return annotations;

                    return reference.key === References.CurrentLogSpans.key
                        ? spans
                        : options.fiber.getRef(reference);
                },
            },
        });

        const cause =
            Cause.hasFails(options.cause) || Cause.hasDies(options.cause)
                ? [redact(Cause.pretty(options.cause))]
                : [];

        const message = [options.message].flat();

        return logger.log({
            ...options,
            fiber,
            cause: Cause.empty,
            message: [
                ...message.map(<Part>(part: Part) =>
                    redactLogged(part, redact)
                ),
                ...cause,
            ],
        });
    });

// The spans.

/** The host's span behind each span a plugin holds: the host's tracer gets its own spans as parents and links. */
const inner = new WeakMap<object, Tracer.AnySpan>();

const unwrapped = <Span extends Tracer.AnySpan>(span: Span): Tracer.AnySpan =>
    inner.get(span) ?? span;

/** The attributes of a span or of a link, with the plugin's secrets replaced in each key and each text. */
const redactedAttributes = (
    attributes: Tracer.SpanLink["attributes"],
    redact: Redactor
): Tracer.SpanLink["attributes"] =>
    Object.fromEntries(
        Object.entries(attributes).map(([key, value]) => [
            redact(key),
            redactLogged(value, redact),
        ])
    );

const redactedLinks = (
    links: ReadonlyArray<Tracer.SpanLink>,
    redact: Redactor
): Array<Tracer.SpanLink> =>
    links.map((link) => ({
        span: unwrapped(link.span),
        attributes: redactedAttributes(link.attributes, redact),
    }));

/**
 * A span of the host as a plugin's Effect holds it: what the plugin writes on it (an attribute, an event, a
 * link) reaches the host's span with the plugin's secrets replaced. The host's own span of a part
 * (`plugin.<name>.<part>`) is given this way, so `Effect.annotateCurrentSpan` of a plugin is redacted too.
 */
export const redactingSpan = (
    span: Tracer.Span,
    redact: Redactor
): Tracer.Span => {
    const view: Tracer.Span = {
        _tag: "Span",
        get name() {
            return span.name;
        },
        get spanId() {
            return span.spanId;
        },
        get traceId() {
            return span.traceId;
        },
        get parent() {
            return span.parent;
        },
        get annotations() {
            return span.annotations;
        },
        get status() {
            return span.status;
        },
        get attributes() {
            return span.attributes;
        },
        get links() {
            return span.links;
        },
        get sampled() {
            return span.sampled;
        },
        get kind() {
            return span.kind;
        },
        end: (endTime, exit) => span.end(endTime, exit),
        attribute: (key, value) =>
            span.attribute(redact(String(key)), redactLogged(value, redact)),
        event: (name, startTime, attributes) =>
            span.event(
                redact(String(name)),
                startTime,
                attributes === undefined
                    ? undefined
                    : redactedAttributes(attributes, redact)
            ),
        addLinks: (links) => span.addLinks(redactedLinks(links, redact)),
    };

    inner.set(view, span);

    return view;
};

/** The current span of the host as a plugin's fiber gets it. A span of another process has nothing to write on. */
export const redactingParent = (
    span: Tracer.AnySpan,
    redact: Redactor
): Tracer.AnySpan =>
    span._tag === "Span" ? redactingSpan(span, redact) : span;

/**
 * The host's tracer as a plugin's Effect gets it: a span that the plugin opens (`Effect.withSpan`, `Effect.fn`)
 * is the host's span with a redacted name, and what the plugin writes on it is redacted as above.
 */
export const redactingTracer = (
    tracer: Tracer.Tracer,
    redact: Redactor
): Tracer.Tracer =>
    Tracer.make({
        span: (options) =>
            redactingSpan(
                tracer.span({
                    ...options,
                    name: redact(String(options.name)),
                    parent: Option.map(options.parent, unwrapped),
                    links: redactedLinks(options.links, redact),
                }),
                redact
            ),
        context: tracer.context,
    });

// The console.

/**
 * The host's console as a plugin's Effect gets it (`Console.log` of Effect): every text of every argument has
 * the plugin's secrets replaced. A plugin that calls the `console` of Node itself writes past the host.
 */
export const redactingConsole = (
    console: Console.Console,
    redact: Redactor
): Console.Console => {
    const safe = <Args extends ReadonlyArray<unknown>>(args: Args) =>
        args.map(<Arg>(arg: Arg) => redactLogged(arg, redact));

    return {
        assert: (condition, ...args) =>
            console.assert(condition, ...safe(args)),
        clear: () => console.clear(),
        count: (label) =>
            console.count(label === undefined ? label : redact(label)),
        countReset: (label) =>
            console.countReset(label === undefined ? label : redact(label)),
        debug: (...args) => console.debug(...safe(args)),
        dir: (item, options) =>
            console.dir(redactLogged(item, redact), options),
        dirxml: (...args) => console.dirxml(...safe(args)),
        error: (...args) => console.error(...safe(args)),
        group: (...args) => console.group(...safe(args)),
        groupCollapsed: (...args) => console.groupCollapsed(...safe(args)),
        groupEnd: () => console.groupEnd(),
        info: (...args) => console.info(...safe(args)),
        log: (...args) => console.log(...safe(args)),
        table: (data, properties) =>
            console.table(redactLogged(data, redact), properties),
        time: (label) =>
            console.time(label === undefined ? label : redact(label)),
        timeEnd: (label) =>
            console.timeEnd(label === undefined ? label : redact(label)),
        timeLog: (label, ...args) =>
            console.timeLog(
                label === undefined ? label : redact(label),
                ...safe(args)
            ),
        trace: (...args) => console.trace(...safe(args)),
        warn: (...args) => console.warn(...safe(args)),
    };
};
