// A plugin with one part of each kind, each of which writes down the `haumea/…` keys of the context it runs with:
// what `Effect.context()` answers and what the running fiber holds (`Fiber.getCurrent()`). The tests of the
// confinement read what each part saw, on a direct call and inside a real Ticket.
import { Context, Effect, Fiber, Layer, Schema } from "effect";
import type { API } from "../../../src/plugin.ts";

/** What each part saw, by the name of the part. */
export const seen = new Map<string, ReadonlyArray<string>>();

const haumeaKeys = (context: Context.Context<never>) =>
    [...context.mapUnsafe.keys()].filter((key) => key.startsWith("haumea/"));

/** Write down the `haumea/…` keys that this Effect and its fiber can read. */
export const record = (part: string) =>
    Effect.gen(function* () {
        const context = yield* Effect.context<never>();
        const fiber = Fiber.getCurrent();

        seen.set(
            part,
            [
                ...new Set([
                    ...haumeaKeys(context),
                    ...(fiber === undefined ? [] : haumeaKeys(fiber.context)),
                ]),
            ].sort()
        );
    });

/**
 * The services of a serving host, by their keys, as stand-ins: a part that saw one of them would have reached
 * the host's Engine, state, Policy or tools.
 */
export const RUNTIME = [
    "haumea/Engine",
    "haumea/Store",
    "haumea/PolicySource",
    "haumea/PolicyStore",
    "haumea/Toolbox",
    "haumea/Approvals",
    "haumea/Journal",
    "haumea/Outbox",
    "haumea/Executor",
    "haumea/Channels",
    "haumea/Config",
    "haumea/Inbox",
];

/** A context with every service of `RUNTIME`, for a direct call that runs as a serving host runs a part. */
export const runtimeContext = (): Context.Context<never> =>
    Context.makeUnsafe(
        new Map(RUNTIME.map((key) => [key, { stand: `in for ${key}` }]))
    );

/** Run `work` with the stand-ins of the host's services next to what it has. */
export const asServing = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    Effect.updateContext(work, (context: Context.Context<R>) =>
        Context.merge(context, runtimeContext())
    );

/** What a part of each kind may see of haumea, and nothing more. */
export const PUBLIC = {
    tool: [
        "haumea/plugin/CurrentTicket",
        "haumea/plugin/PluginData",
        "haumea/plugin/ToolCall",
    ],
    ticket: ["haumea/plugin/CurrentTicket", "haumea/plugin/PluginData"],
    command: ["haumea/plugin/CurrentCommand", "haumea/plugin/PluginData"],
    plain: ["haumea/plugin/PluginData"],
    /** A full Source's own Inbox (`plugins/declared/source.ts`), and the plugin's data. */
    source: ["haumea/Inbox", "haumea/plugin/PluginData"],
} as const;

/** The probe: one part of each kind that a plugin can give with `haumea.plugin`. */
export const probe = (haumea: typeof API) =>
    haumea.plugin({
        name: "probe",
        layer: Layer.effectDiscard(record("layer")),
        start: Effect.gen(function* () {
            yield* record("start");
            yield* Effect.addFinalizer(() => record("start.finalizer"));
        }),
        tools: [
            haumea.tool({
                name: "probe_read",
                description: "Write down what a tool's run sees.",
                parameters: Schema.Struct({}),
                readOnly: true,
                run: () =>
                    Effect.gen(function* () {
                        yield* record("tool");
                        yield* Effect.addFinalizer(() =>
                            record("tool.finalizer")
                        );

                        return "probed";
                    }),
            }),
            haumea.tool({
                name: "probe_write",
                description: "A write whose outcome reconcile reads.",
                parameters: Schema.Struct({}),
                run: () => Effect.succeed("written"),
                reconcile: () =>
                    Effect.as(record("reconcile"), "done" as const),
            }),
        ],
        hooks: haumea.hooks({
            toolCall: () => record("hook.toolCall"),
            toolResult: () => record("hook.toolResult"),
            activity: () => record("hook.activity"),
        }),
        commands: [
            haumea.command({
                name: "probe",
                description: "Write down what a command sees.",
                run: () => record("command"),
            }),
        ],
        models: [
            haumea.model({
                name: "probe",
                generate: () => Effect.as(record("model"), { text: "probed" }),
            }),
        ],
        notes: () => Effect.as(record("notes"), "The probe's notes."),
        skills: [
            {
                name: "probe",
                description: "A probe's skill.",
                text: () => Effect.as(record("skill"), "The probe's skill."),
            },
        ],
        status: () =>
            Effect.as(record("status"), [{ label: "Probe", value: "on" }]),
        panels: [
            {
                id: "probe",
                title: "Probe",
                render: () =>
                    Effect.as(record("panel"), [
                        { kind: "text" as const, text: "probed" },
                    ]),
            },
        ],
        sources: [
            haumea.source({
                kind: "probehook",
                description: "A webhook that writes down what it sees.",
                settings: Schema.Struct({}),
                verify: () => Effect.as(record("source.verify"), true),
                receive: () =>
                    Effect.as(record("source.receive"), {
                        id: "m1",
                        thread: "t1",
                        actor: { id: "u1", name: "Ann" },
                        text: "hello",
                    }),
                send: () => record("source.send"),
            }),
            haumea.source({
                kind: "probepoll",
                description: "A poll that writes down what it sees.",
                settings: Schema.Struct({}),
                poll: {
                    every: "1 minute",
                    run: () =>
                        Effect.as(record("source.poll"), {
                            events: [],
                            cursor: 1,
                        }),
                },
            }),
        ],
    });
