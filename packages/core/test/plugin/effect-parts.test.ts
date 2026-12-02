// The other parts of a plugin written with Effect: a command with its context as a service, notes, a skill text,
// status and a panel, a custom model that streams, a simple Source, the activity hook and `reconcile`; and the
// span and the log annotations that each of them runs in.
import { it } from "@effect/vitest";
import { Context, Data, Effect, Layer, Option, Schema, Stream } from "effect";
import { describe, expect } from "vitest";
import {
    CurrentCommand,
    CurrentTicket,
    PluginData,
    ToolCall,
} from "../../src/plugin.ts";
import { ticketNotes } from "../../src/plugins/notes.ts";
import {
    askModel,
    callTool,
    loadPlugin,
    notifyActivity,
    postSource,
    readSkill,
    readStatus,
    renderPanel,
    runCommand,
    sendSource,
} from "../../src/testing.ts";

class Team extends Context.Service<Team, { readonly name: string }>()(
    "test/Team"
) {}

class NoSuchTeam extends Data.TaggedError("NoSuchTeam")<{
    readonly message: string;
}> {}

const team = Layer.succeed(Team, { name: "payments" });

const load = loadPlugin(
    (haumea) =>
        haumea.plugin({
            name: "team",
            layer: team,
            notes: (ticket) =>
                Effect.gen(function* () {
                    const current = yield* CurrentTicket;

                    return `${(yield* Team).name} owns ${current.id} (${ticket.title}).`;
                }),
            skills: [
                {
                    name: "escalate",
                    description: "How to escalate.",
                    text: () =>
                        Effect.map(Team, ({ name }) => `Page ${name} first.`),
                },
            ],
            status: () =>
                Effect.map(Team, ({ name }) => [
                    { label: "Team", value: name },
                ]),
            panels: [
                {
                    id: "team",
                    title: "Team",
                    render: () =>
                        Effect.map(Team, ({ name }) => [
                            { kind: "text" as const, text: `Team ${name}` },
                        ]),
                },
            ],
            commands: [
                haumea.command({
                    name: "team",
                    description: "Print the team.",
                    run: (words) =>
                        Effect.gen(function* () {
                            const command = yield* CurrentCommand;
                            const data = yield* PluginData;

                            if (words[0] === "missing")
                                return yield* new NoSuchTeam({
                                    message: "No team has that name.",
                                });

                            yield* data
                                .store("seen")
                                .set("last", command.words[0] ?? "");
                            yield* command.say(
                                `${(yield* Team).name} in ${command.cwd}: ${command.words.join(" ")}`
                            );
                        }),
                }),
            ],
            hooks: haumea.hooks({
                activity: (entry) =>
                    Effect.flatMap(PluginData, (data) =>
                        data.store("seen").set(entry.id, entry.kind)
                    ),
            }),
            models: [
                haumea.model({
                    name: "echo",
                    generate: (request) =>
                        Stream.make(
                            { text: "You said: " },
                            { text: String(request.messages.length) },
                            { usage: { inputTokens: 3, outputTokens: 2 } }
                        ),
                }),
                haumea.model({
                    name: "whole",
                    generate: () =>
                        Effect.map(Team, ({ name }) => ({ text: name })),
                }),
            ],
            sources: [
                haumea.source({
                    kind: "chat",
                    description: "A chat.",
                    settings: Schema.Struct({ secret: Schema.String }),
                    verify: (request, settings) =>
                        Effect.succeed(
                            request.headers["x-key"] === settings.secret ||
                                "The key does not match."
                        ),
                    receive: (body) =>
                        Effect.map(Team, ({ name }) => ({
                            id: "m1",
                            thread: "t1",
                            actor: { id: "u1", name: "Ann" },
                            text: `${name}: ${JSON.stringify(body)}`,
                        })),
                    send: (message) =>
                        message.text === "gone"
                            ? Effect.succeed({
                                  retry: false as const,
                                  reason: "The channel is gone.",
                              })
                            : Effect.void,
                }),
            ],
            tools: [
                haumea.tool({
                    name: "team_span",
                    description: "Say which span this runs in.",
                    parameters: Schema.Struct({}),
                    run: () =>
                        Effect.gen(function* () {
                            const span = yield* Effect.currentSpan;
                            const parent = Option.getOrThrow(span.parent);
                            const call = yield* ToolCall;

                            const outer =
                                parent._tag === "Span"
                                    ? `${parent.name} ${[...parent.attributes].map(([key, value]) => `${key}=${String(value)}`).join(" ")}`
                                    : "external";

                            return `${span.name} < ${outer} (${call.id})`;
                        }).pipe(Effect.withSpan("team.lookup")),
                    reconcile: () =>
                        Effect.map(ToolCall, ({ id }) =>
                            id === "written" ? ("done" as const) : undefined
                        ),
                }),
            ],
        }),
    { name: "team" }
);

describe("the parts of a plugin written with Effect", () => {
    it.effect(
        "runs a command with its context as a service, and fails with its typed error",
        () =>
            Effect.gen(function* () {
                const plugin = yield* load;

                expect(
                    yield* runCommand(plugin, "team", ["a", "b"], {
                        cwd: "/work",
                    })
                ).toEqual(["payments in /work: a b"]);

                const failure = yield* runCommand(plugin, "team", [
                    "missing",
                ]).pipe(Effect.flip);

                // The failure crosses out of the plugin's fiber as a copy that the host owns: its tag and its text.
                expect(failure).toMatchObject({
                    _tag: "NoSuchTeam",
                    message: "No team has that name.",
                });
            })
    );

    it.effect(
        "answers notes, a skill text, status rows and a panel from the plugin's services",
        () =>
            Effect.gen(function* () {
                const plugin = yield* load;

                const [notes] = yield* ticketNotes([plugin], {
                    id: "t9",
                    title: "Refund",
                    source: "chat",
                });

                expect(notes?.notes).toBe("payments owns t9 (Refund).");
                expect(yield* readSkill(plugin, "escalate")).toBe(
                    "Page payments first."
                );
                expect(yield* readStatus(plugin)).toEqual([
                    { label: "Team", value: "payments" },
                ]);
                expect(yield* renderPanel(plugin, "team")).toEqual([
                    { kind: "text", text: "Team payments" },
                ]);
            })
    );

    it.effect(
        "joins the pieces of a model that streams, and takes a whole answer from an Effect",
        () =>
            Effect.gen(function* () {
                const plugin = yield* load;

                expect(
                    yield* askModel(plugin, "echo", {
                        messages: [{ role: "user", text: "hi" }],
                    })
                ).toMatchObject({
                    text: "You said: 1",
                    usage: { inputTokens: 3, outputTokens: 2 },
                });
                expect(
                    (yield* askModel(plugin, "whole", {
                        messages: [],
                    })).text
                ).toBe("payments");
            })
    );

    it.effect("verifies, receives and sends as a simple Source does", () =>
        Effect.gen(function* () {
            const plugin = yield* load;
            const [chat] = plugin.sources;

            if (chat === undefined) return expect.fail("no Source kind");

            const settings = { secret: "k3y-value" };

            const refused = yield* postSource(chat, settings, {
                text: "hi",
            });

            expect(refused.status).toBe(401);

            const taken = yield* postSource(
                chat,
                settings,
                { text: "hi" },
                { headers: { "x-key": "k3y-value" } }
            );

            expect(taken.status).toBe(202);
            expect(taken.admitted[0]?.text).toBe('payments: {"text":"hi"}');

            const message = {
                id: "o1",
                channel: { source: "test", address: "t1" },
                text: "gone",
                purpose: "result" as const,
            };

            expect(yield* sendSource(chat, settings, message)).toMatchObject({
                success: false,
                retry: false,
            });
            expect(
                yield* sendSource(chat, settings, {
                    ...message,
                    text: "hello",
                })
            ).toEqual({ success: true });
        })
    );

    it.effect(
        "tells the activity hook, and reads a cut write with reconcile",
        () =>
            Effect.gen(function* () {
                const plugin = yield* load;
                const [tool] = plugin.tools;

                yield* notifyActivity(plugin, {
                    id: "e1",
                    at: 1,
                    kind: "opened",
                    state: "open",
                    title: "A Ticket",
                    text: "",
                });

                expect(
                    yield* (
                        tool?.reconcile?.({}, { id: "written" }) ??
                            Effect.succeed("no reconcile")
                    )
                ).toBe("done");
                expect(
                    yield* (
                        tool?.reconcile?.({}, { id: "other" }) ??
                            Effect.succeed("no reconcile")
                    )
                ).toBeUndefined();
            })
    );

    it.effect(
        "runs a tool in a span named for the plugin and the tool, under the host's span",
        () =>
            Effect.gen(function* () {
                const plugin = yield* load;

                const output = yield* callTool(
                    plugin,
                    "team_span",
                    {},
                    "call-3"
                ).pipe(Effect.withSpan("agent.tool"));

                expect(output.text).toBe(
                    "team.lookup < plugin.team.tool.team_span plugin=team call=call-3 ticket=test-ticket (call-3)"
                );
            })
    );
});
