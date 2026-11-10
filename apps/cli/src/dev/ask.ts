// A terminal harness: talk to haumea as an allowed Teams person, with no Teams tenant. For local tests only.
import { NodeRuntime } from "@effect/platform-node";
import { Effect, Schedule } from "effect";
import { runtime } from "@haumea/core/app/runtime.ts";
import { Engine } from "@haumea/core/core/engine.ts";
import { Toolbox } from "@haumea/core/tools/mcp.ts";
import { operatorCommand } from "./commands.ts";
import { App } from "./layers.ts";
import { spokenReports, summary } from "./summary.ts";
import { ask, message, terminal } from "./terminal.ts";

const program = Effect.gen(function* () {
    const engine = yield* Engine;
    const tools = (yield* Toolbox).tools;

    yield* Effect.sync(() =>
        console.log(
            `haumea dev harness. ${tools.length} MCP tools. Empty line to quit.\n`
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

NodeRuntime.runMain(program.pipe(Effect.scoped, Effect.provide(App)));
