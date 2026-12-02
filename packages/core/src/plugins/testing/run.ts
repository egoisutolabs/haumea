// Owns how a test of a plugin runs. Every helper of the kit returns an Effect, in the test's own fiber: its Clock,
// its HTTP client and its Layers are the plugin's. This file has the ways to run one: `effectTest` for `node:test`
// (what `haumea plugin test` runs), `run` for a test written with `await`, and the helpers that only make sense in
// a test's scope: `startPlugin`, the typed `runTool`, `readNotes` and `passingTime`.
import { test } from "node:test";
import {
    Cause,
    type Duration,
    Effect,
    Exit,
    Fiber,
    Layer,
    Predicate,
    type Scope,
} from "effect";
import { TestClock } from "effect/testing";
import type { TicketFacts, ToolArgs } from "../../agent/tool.ts";
import type { Erased } from "../declared/host.ts";
import type { DeclaredTool, ToolFailure } from "../declared/tool.ts";
import type { LoadedPlugin } from "../loaded.ts";
import { ticketNotes } from "../notes.ts";
import type { PluginToolAnswer } from "../tool.ts";
import type { PluginFailure } from "../work.ts";
import type { TestedPlugins } from "./calls.ts";
import { spanCollector } from "./trace.ts";

/** What a test may put in place of a plugin's own services. */
export interface StartOptions {
    /**
     * A Layer in place of the plugin's own: a fake client, a pool of one. The plugin's Layer is then not built
     * at all, so its real client never opens. It must give every service the plugin's parts read.
     */
    readonly layer?: Layer.Layer<never, Erased, Erased>;
}

/**
 * Open the plugin's Layer and run its scoped start, as serving does, in the scope of the test: every call after
 * it shares the same services, and the finalizers run when the scope closes. Without it, each call of a part
 * builds the Layer for itself and closes it when the call ends. A Layer or a start that fails is the Effect's
 * failure, with a text that names the plugin and the part.
 */
export const startPlugin = (
    plugins: TestedPlugins,
    options: StartOptions = {}
): Effect.Effect<void, PluginFailure, Scope.Scope> =>
    Effect.forEach(
        [plugins].flat().flatMap((plugin) => plugin.hosts ?? []),
        (host) => host.open(options.layer),
        { discard: true }
    );

/** The two ways to name the tool of a typed run: its declaration, or its name with the failures a test expects. */
export interface RunTool {
    <A, E>(
        plugin: LoadedPlugin,
        tool: DeclaredTool<Erased, string, A, E>,
        args: NoInfer<A>,
        id?: string
    ): Effect.Effect<PluginToolAnswer, E>;
    <E extends ToolFailure = ToolFailure>(
        plugin: LoadedPlugin,
        tool: string,
        args: ToolArgs,
        id?: string
    ): Effect.Effect<PluginToolAnswer, E>;
}

/**
 * Run a tool and keep its failure typed: the Effect fails with the tool's own error, so a test asserts its tag
 * with `Effect.flip` or `Effect.exit`. A defect and an interruption stay what they are. The arguments are decoded
 * by the tool's Schema; ones that do not fit are a defect. Name the tool, and give its failures as the type
 * argument (`runTool<Down | Busy>(plugin, "deploy", args)`); or give the declared tool itself, when the module
 * exports it, and the arguments and the failures have the tool's own types.
 */
export const runTool: RunTool = <E>(
    plugin: LoadedPlugin,
    tool: string | { readonly name: string },
    args: ToolArgs,
    id = "test-call"
): Effect.Effect<PluginToolAnswer, E> =>
    Effect.suspend(() => {
        const name = Predicate.isString(tool) ? tool : tool.name;

        const typed = (plugin.hosts ?? [])
            .map((host) => host.tools.get(name))
            .find((found) => found !== undefined);

        if (typed === undefined)
            throw new Error(
                `Plugin ${plugin.name} has no tool ${name}. Its tools: ${plugin.tools.map((entry) => entry.name).join(", ") || "none"}.`
            );

        // SAFETY: the failure of the run is the tool's own error: the declared tool carries its type, and a test
        // that names the tool says which failures it expects.
        return typed(args, { id }) as Effect.Effect<PluginToolAnswer, E>;
    });

/** The Ticket that notes are read for in a test that names none. */
const TEST_TICKET: TicketFacts = {
    id: "test-ticket",
    title: "A test",
    source: "test",
};

/**
 * Read the plugin's notes as the host puts them into the prompt of one Ticket: the fixed text, then what the
 * notes function answers for that Ticket, redacted and under the limit. A function that fails or is late gives
 * no note, as in the host: the cause is a warning in the log.
 */
export const readNotes = (
    plugin: LoadedPlugin,
    ticket: Partial<TicketFacts> = {}
): Effect.Effect<string> =>
    Effect.map(
        ticketNotes([plugin], { ...TEST_TICKET, ...ticket }),
        ([noted]) => noted?.notes ?? ""
    );

/**
 * Wait for a fiber while the test's clock moves: each round passes `step` of time and lets pending promises
 * settle. Use it for work that sleeps, such as a retry with a Schedule or a tool that waits for its deadline.
 */
export const passingTime = <A, E>(
    fiber: Fiber.Fiber<A, E>,
    step: Duration.Input = "250 millis"
): Effect.Effect<A, E> =>
    Effect.gen(function* () {
        while (fiber.pollUnsafe() === undefined) {
            yield* TestClock.adjust(step);
            yield* Effect.promise(
                () => new Promise<void>((resolve) => setImmediate(resolve))
            );
        }

        return yield* Fiber.join(fiber);
    });

/** What a test's Effect runs with. */
export interface TestOptions<R> {
    /** Layers for the test: a fake `HttpClient`, a double of the plugin's own service. */
    readonly layer?: Layer.Layer<R, Erased>;
    /**
     * `"test"` for a `TestClock`: time moves only when the test moves it (`TestClock.adjust`, `passingTime`).
     * `"live"` for the real clock. `effectTest` runs on a `TestClock` unless told otherwise, as `it.effect` does;
     * `run` on the real clock, as `Effect.runPromise` does. A test of `runTicket` needs the real clock, or a
     * clock that it moves.
     */
    readonly clock?: "test" | "live";
    /**
     * Print the spans of the plugins' parts after the run: one line for each part that ran, with its time and
     * how it ended, and under it the spans the part made itself. `haumea plugin test --trace` turns it on for
     * every test.
     */
    readonly trace?: boolean;
}

/** The variable that `haumea plugin test --trace` sets for the tests it runs. */
export const TRACE_VARIABLE = "HAUMEA_PLUGIN_TRACE";

/** The error a test runner shows for an Effect that did not succeed: the plugin's own error when there is one. */
const failureOf = (cause: Cause.Cause<unknown>): Error => {
    if (Cause.hasInterruptsOnly(cause))
        return new Error("The test's Effect was interrupted.");

    const found = Cause.squash(cause);

    // An assertion that failed, and any other error with words of its own, is shown as it is: with its diff, its
    // class and its stack.
    if (found instanceof Error && found.message !== "") return found;

    const tag =
        Predicate.hasProperty(found, "_tag") && Predicate.isString(found._tag)
            ? `${found._tag}: `
            : "";

    const text = Predicate.isString(found) ? found : JSON.stringify(found);

    return new Error(
        `The test's Effect failed with ${tag}${text}. A failure that the test expects is read with Effect.flip or Effect.exit.`,
        { cause: found }
    );
};

/**
 * Run a test's Effect to a promise: in a scope that closes when it ends, with the given Layers, on the real clock
 * unless `clock` is `"test"`. A failure rejects with one readable error: the Effect's own error when it is one.
 * For a test written with `await` in any runner.
 */
export const run = <A, E, R = never>(
    effect: Effect.Effect<A, E, R | Scope.Scope>,
    options: TestOptions<R> = {}
): Promise<A> => {
    const collector =
        (options.trace ?? process.env[TRACE_VARIABLE] === "1")
            ? spanCollector()
            : undefined;

    const provided = Effect.scoped(effect).pipe(
        // SAFETY: the Layer gives `R`; a test without one has an Effect that needs nothing.
        Effect.provide(
            (options.layer ?? Layer.empty) as Layer.Layer<R, Erased>
        ),
        options.clock === "test"
            ? Effect.provide(TestClock.layer())
            : (work) => work,
        collector === undefined
            ? (work) => work
            : Effect.provide(collector.layer)
    );

    return Effect.runPromiseExit(provided).then((exit) => {
        if (collector !== undefined)
            for (const line of collector.lines()) console.log(`  span ${line}`);

        if (Exit.isSuccess(exit)) return exit.value;

        throw failureOf(exit.cause);
    });
};

/**
 * One test of `node:test`, the runner of `haumea plugin test`, whose body is an Effect:
 * `effectTest("greets", Effect.gen(function* () { ... }))`. The Effect runs as `run` runs it: in a scope, with the
 * Layers of `options`, and on a `TestClock`. Give a function that returns the Effect to build it when the test
 * runs.
 */
export const effectTest = <E, R = never>(
    name: string,
    effect:
        | Effect.Effect<void, E, R | Scope.Scope>
        | (() => Effect.Effect<void, E, R | Scope.Scope>),
    options: TestOptions<R> = {}
): void => {
    void test(name, () =>
        run(Effect.isEffect(effect) ? effect : Effect.suspend(effect), {
            ...options,
            clock: options.clock ?? "test",
        })
    );
};
