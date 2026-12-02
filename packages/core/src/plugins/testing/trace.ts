// Owns the view of a plugin's spans without a collector: a tracer that keeps every span of a run in memory, and
// the tree of them as lines of text. `haumea plugin test --trace` and `haumea ask --trace` print it, so an author
// sees which parts ran, in which order, for how long, and how each ended.
import { Exit, Layer, Option, Tracer } from "effect";

/** One line for each span that a plugin's part made, with the spans under it indented. */
const lines = (
    spans: ReadonlyArray<Tracer.NativeSpan>
): ReadonlyArray<string> => {
    const children = new Map<
        Tracer.AnySpan | undefined,
        Array<Tracer.NativeSpan>
    >();

    for (const span of spans) {
        const parent = Option.getOrUndefined(span.parent);

        children.set(parent, [...(children.get(parent) ?? []), span]);
    }

    // The spans of this tracer, by themselves: a parent that is one of them is found here with its own type.
    const own = new Map<Tracer.AnySpan, Tracer.NativeSpan>(
        spans.map((span) => [span, span])
    );

    const line = (
        span: Tracer.NativeSpan,
        depth: number
    ): ReadonlyArray<string> => {
        const { status } = span;

        const how =
            status._tag === "Ended"
                ? `${(Number(status.endTime - span.startTime) / 1_000_000).toFixed(1)} ms, ${Exit.isSuccess(status.exit) ? "ok" : "failed"}`
                : "not ended";

        const attributes = [...span.attributes]
            .map(([key, value]) => `${key}=${String(value)}`)
            .join(" ");

        return [
            `${"  ".repeat(depth)}${span.name} (${how})${attributes === "" ? "" : ` ${attributes}`}`,
            ...(children.get(span) ?? []).flatMap((child) =>
                line(child, depth + 1)
            ),
        ];
    };

    // A span of a plugin's part is named `plugin.<plugin>.<part>`. The host's own spans above it are left out.
    const isPart = (span: Tracer.NativeSpan) => span.name.startsWith("plugin.");

    const underPart = (span: Tracer.NativeSpan): boolean => {
        const parent = Option.match(span.parent, {
            onNone: () => undefined,
            onSome: (found) => own.get(found),
        });

        return parent !== undefined && (isPart(parent) || underPart(parent));
    };

    return spans
        .filter((span) => isPart(span) && !underPart(span))
        .flatMap((span) => line(span, 0));
};

/**
 * A tracer that keeps the spans of a run, as a Layer, and the lines of their tree. The spans of a plugin's parts
 * are named `plugin.<plugin>.<part>`; what a part makes with `Effect.withSpan` is under its span.
 */
export const spanCollector = () => {
    const spans: Array<Tracer.NativeSpan> = [];

    const tracer = Tracer.make({
        span: (options) => {
            const span = new Tracer.NativeSpan(options);

            spans.push(span);

            return span;
        },
    });

    return {
        layer: Layer.succeed(Tracer.Tracer, tracer),
        /** The tree so far. */
        lines: () => lines(spans),
    };
};
