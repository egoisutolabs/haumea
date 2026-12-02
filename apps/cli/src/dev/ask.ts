// A terminal harness: talk to haumea as an allowed Teams person, with no Teams tenant. For local tests only. A line
// that starts with `/` is an operator's action, and on quit it prints a summary of the session. With `--offline`
// a built-in rule model answers in place of both model roles (`offline.ts`).
import { NodeRuntime } from "@effect/platform-node";
import { Journal } from "@haumea/core/agent/journal.ts";
import { runtime } from "@haumea/core/app/runtime.ts";
import { type EngineForPeople, Engine } from "@haumea/core/core/engine.ts";
import type { Ticket } from "@haumea/core/core/models/ticket.ts";
import { Store } from "@haumea/core/core/ports.ts";
import { Toolbox } from "@haumea/core/tools/mcp.ts";
import { spanCollector } from "@haumea/core/plugins/testing/trace.ts";
import { Effect, Layer, Logger, References, Schedule } from "effect";
import { App } from "./layers.ts";
import { OFFLINE_NOTICE, askOptions, askWords } from "./offline.ts";
import { SessionPolicy } from "./policy.ts";
import { THREAD, ask, message, terminal } from "./terminal.ts";

/** The operator's commands of the harness: what a person does outside a conversation (`EngineForPeople`). */
const operatorCommand = (engine: EngineForPeople, line: string) =>
    Effect.gen(function* () {
        const [command = "", target = "", ...rest] = line.slice(1).split(/\s+/);
        const text = rest.join(" ");

        const say = (what: string) =>
            Effect.sync(() => console.log(`[haumea] ${what}`));

        const answer = (done: boolean, did: string, not: string) =>
            say(done ? did : not);

        switch (command) {
            case "stop":
                return yield* engine
                    .stop(target, text || "stopped by the operator")
                    .pipe(Effect.andThen(say(`stopped ${target}`)));
            case "retry":
                return yield* engine
                    .retry(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `retrying ${target}`,
                                `${target} is not blocked or failed`
                            )
                        )
                    );
            case "status":
                return yield* engine
                    .requestStatus(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `asked ${target} for its status`,
                                `${target} is not waiting`
                            )
                        )
                    );
            case "note":
                return yield* engine
                    .note(target, text)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `noted on ${target}`,
                                `${target} is not open`
                            )
                        )
                    );
            case "reevaluate":
                return yield* engine
                    .reevaluate(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `${target} goes to a fresh Eval`,
                                `no Trigger ${target}`
                            )
                        )
                    );
            case "unsubscribe":
                return yield* engine
                    .unsubscribe(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `every Ticket left ${target}`,
                                `no Ticket was on ${target}`
                            )
                        )
                    );
            case "dismiss":
                return yield* engine
                    .dismiss(target)
                    .pipe(
                        Effect.flatMap((done) =>
                            answer(
                                done,
                                `dismissed ${target}`,
                                `${target} is not an unavailable Decision`
                            )
                        )
                    );
            default:
                return yield* say(
                    "commands: /stop <ticket> [reason], /retry <ticket>, /status <ticket>, /note <ticket> <text>, /reevaluate <trigger>, /unsubscribe <thread>, /dismiss <decision>"
                );
        }
    });

/** The Reports that a person can use (not `progress`), over every Ticket. */
const spokenReports = Effect.gen(function* () {
    const tickets = yield* (yield* Store).tickets;

    return tickets.reduce(
        (count, ticket) =>
            count +
            ticket.reports.filter((entry) => entry.state !== "progress").length,
        0
    );
});

/** The evidence of a Ticket's `ready` Reports: each cited call, and the tool the Journal knows it by. */
const evidenceLines = (ticket: Ticket) =>
    Effect.gen(function* () {
        const journal = yield* Journal;
        const lines: Array<string> = [];

        for (const report of ticket.reports) {
            for (const entry of report.evidence ?? []) {
                const intent = yield* journal.intent(ticket.id, entry.callId);
                // A call a script made: `<ticket>/<outer call>:<n>`; the outer call's intent says which script.
                const outer = /^[^/]+\/(.+):\d+$/.exec(entry.callId)?.[1];

                const via =
                    outer === undefined
                        ? undefined
                        : yield* journal.intent(ticket.id, outer);

                lines.push(
                    `    evidence ${entry.callId} (${intent?.tool ?? "in the transcript"}${via === undefined ? "" : `, via ${via.tool}`}): ${entry.claim}${entry.quote === undefined ? "" : ` "${entry.quote}"`}`
                );
            }
        }

        return lines;
    });

/** On quit: each Ticket of the session, and each Decision on the terminal Thread, for a person to check. */
export const summary = Effect.gen(function* () {
    const store = yield* Store;
    const tickets = yield* store.tickets;

    const lines = [
        "",
        "Tickets:",
        ...(yield* Effect.forEach(tickets, (ticket) =>
            Effect.map(evidenceLines(ticket), (evidence) => [
                `  ${ticket.id} "${ticket.title}" assignments=${(ticket.assignments ?? []).length} ${ticket.ended === undefined ? "open" : `ended ${ticket.ended.outcome}`} reports=${ticket.reports.map((entry) => entry.state).join(",")}`,
                ...evidence,
            ])
        )).flat(),
        "Decisions:",
        ...(yield* store.decisions(THREAD)).map(
            (decision) =>
                `  ${decision.triggerId} ${decision.kind}${decision.ticketId === undefined ? "" : ` ${decision.ticketId}`}: ${decision.reason}`
        ),
    ];

    yield* Effect.sync(() => console.log(lines.join("\n")));
});

/** The session: read lines until an empty one, and wait for the answer to each message. */
const session = (offline: boolean, extra: ReadonlyArray<string>) =>
    Effect.gen(function* () {
        const engine = yield* Engine;
        const tools = (yield* Toolbox).tools;
        const policy = yield* SessionPolicy;

        yield* Effect.sync(() =>
            console.log(
                [
                    `haumea in this terminal. ${tools.length} ${tools.length === 1 ? "tool" : "tools"} of plugins and tool servers${tools.length === 0 ? "" : `: ${tools.map((tool) => tool.name).join(", ")}`}. Empty line to quit.`,
                    ...(extra.length === 0
                        ? []
                        : [
                              `Loaded for this run only: ${extra.join(", ")}. The config is not changed.`,
                          ]),
                    // Which Policy decides each call, and the tiers the person gave for this run only.
                    ...policy.lines,
                    ...(offline ? [OFFLINE_NOTICE] : []),
                    "",
                ].join("\n")
            )
        );

        // The same background work as main.ts: restart rule, repair and stall watch, timers, effects, the outbox.
        yield* runtime;

        for (let index = 0; ; index++) {
            const text = (yield* ask("you> ")).trim();

            if (text === "") break;

            // An operator's action (dsh's panel actions), not a message: `/help` lists them.
            if (text.startsWith("/")) {
                yield* operatorCommand(engine, text);
                continue;
            }

            const before = yield* spokenReports;
            const received = yield* engine.receive(message(index, text));

            yield* Effect.sync(() => console.log(`[engine] ${received}`));

            // Wait until the agent made a Report that a person can use, so the prompt does not cut its answer.
            if (
                received === "accepted" ||
                received === "followup" ||
                received === "attached"
            ) {
                yield* spokenReports.pipe(
                    Effect.repeat({
                        until: (count) => count > before,
                        schedule: Schedule.spaced("300 millis"),
                    }),
                    Effect.timeout("10 minutes"),
                    Effect.ignore
                );
            }
        }

        yield* summary;
        terminal.close();
    });

/**
 * The log of `ask --offline --logs`: the lines of the plugins' own parts, which carry the plugin's name, at every
 * level, and of the host only the warnings and errors.
 */
const pluginLines = Logger.layer([
    Logger.make<unknown, void>((line) => {
        const plugin = line.fiber.getRef(References.CurrentLogAnnotations)[
            "plugin"
        ];

        if (
            plugin === undefined &&
            line.logLevel !== "Warn" &&
            line.logLevel !== "Error" &&
            line.logLevel !== "Fatal"
        )
            return;

        Logger.defaultLogger.log(line);
    }),
]).pipe(Layer.merge(Layer.succeed(References.MinimumLogLevel, "Info")));

const options = askOptions(askWords());

if ("problem" in options) {
    console.log(options.problem);
    terminal.close();
    process.exitCode = 1;
} else {
    const spans = options.trace ? spanCollector() : undefined;

    NodeRuntime.runMain(
        session(options.offline, options.plugins).pipe(
            // `--trace`: the spans of the plugins' parts that ran, as a tree, when the session ends.
            Effect.ensuring(
                Effect.sync(() => {
                    for (const line of spans?.lines() ?? [])
                        console.log(`span ${line}`);
                })
            ),
            Effect.scoped,
            Effect.provide(App),
            spans === undefined ? (run) => run : Effect.provide(spans.layer),
            // Offline no model works, so the host's progress lines only hide the answer. Warnings and errors stay:
            // the cause of a tool or a hook that failed inside a plugin is one of them. With `--logs` the lines
            // that a plugin's own parts log stay too, at every level.
            options.offline
                ? options.logs
                    ? Effect.provide(pluginLines)
                    : Effect.provideService(References.MinimumLogLevel, "Warn")
                : (run) => run
        )
    );
}
