// What `haumea serve` prints while it runs. By default a person reads it: the start banner, then only warnings
// and errors, each as one plain line, and one line for a message that started no work for a reason a setting of
// the Policy changes (`serve/decision-lines.ts`). `HAUMEA_LOG=info` (or `debug`) prints every log line in the raw form, for a
// log file or a debug session. An OpenTelemetry collector gets every line in both cases.
import {
    Cause,
    Layer,
    Logger,
    Option,
    Predicate,
    References,
    Schema,
} from "effect";
import { decisionLines, oncePerMinute } from "./decision-lines.ts";

const isFields = Schema.is(Schema.Record(Schema.String, Schema.Json));

/** The value of `HAUMEA_LOG` that asks for the raw lines: `info`, or `debug` for the debug lines too. */
export const rawLog = (
    env: Readonly<Record<string, string | undefined>>
): "info" | "debug" | undefined => {
    const asked = (env["HAUMEA_LOG"] ?? "").trim().toLowerCase();

    return asked === "info" || asked === "debug" ? asked : undefined;
};

const text = (part: Schema.Json): string => {
    if (Predicate.isString(part)) return part;

    if (!isFields(part)) return JSON.stringify(part);

    // The parts of a line that carry the sentence for a person come first; the rest is `name: value`.
    const fields = Object.entries(part).map(([name, value]) => {
        const shown = Predicate.isString(value) ? value : JSON.stringify(value);

        return name === "error" || name === "message"
            ? shown
            : `${name}: ${shown}`;
    });

    return fields.join(", ");
};

/**
 * One log entry as a line for a person: `! what happened: the cause`. No time, no fiber, no stack. `parts` are
 * the texts and the fields that were logged, and `failure` the first line of a failure that came with them.
 */
export const plainLine = (
    parts: ReadonlyArray<Schema.Json>,
    failure = ""
): string =>
    `! ${[...parts.map(text), failure].filter((part) => part !== "").join(": ")}`;

const WARNING = new Set(["Warn", "Error", "Fatal"]);

/**
 * The warning of the agent's turn for a model call that failed (`agent/model-request.ts`). The model's health
 * logs the same failure with the role (`model request failed`), and that line is the one a person reads.
 */
const SAID_TWICE = "model call failed";

/** The fields of the Engine's log line of a Decision (`decisionWriter`, `core/engine/part.ts`). */
const DecisionFields = Schema.Struct({
    source: Schema.String,
    kind: Schema.String,
    reason: Schema.String,
    message: Schema.optionalKey(Schema.String),
});

/** The Decision of a log entry, when the entry is the Engine's line of one that has a sentence. */
const decisionOf = Schema.decodeUnknownOption(
    Schema.Tuple([Schema.Literal("decision"), DecisionFields])
);

const toJson = Schema.decodeUnknownOption(Schema.Json);

/**
 * The console of a person: warnings and errors, one plain line each and the same line at most once a minute, the
 * Decisions a person can change, and the messages that were not judged, at most one line a minute for each Source
 * and reason. Accepted work and every other info line stay out.
 */
const plainLogger = (): Logger.Logger<unknown, void> => {
    const decisions = decisionLines();
    const due = oncePerMinute();

    return Logger.make<unknown, void>(({ message, logLevel, cause, date }) => {
        const decision = decisionOf(message);

        if (Option.isSome(decision)) {
            const line = decisions(decision.value[1], date.getTime());

            if (line !== undefined) console.error(line);

            return;
        }

        if (!WARNING.has(logLevel)) return;

        // What was logged is any value: a part that is no JSON value, such as an error, is shown as its text.
        const parts = (Array.isArray(message) ? message : [message]).map(
            (part) => Option.getOrElse(toJson(part), () => String(part))
        );

        // One failed model request is logged by the model's health and by the agent's turn: one line says it.
        if (parts[0] === SAID_TWICE) return;

        const line = plainLine(
            parts,
            cause.reasons.length === 0
                ? ""
                : (Cause.pretty(cause).split("\n")[0] ?? "").trim()
        );

        // A warning that repeats, such as one for each try of a model that is down, prints once a minute.
        const skipped = due(line, date.getTime());

        if (skipped !== undefined)
            console.error(
                skipped === 0
                    ? line
                    : `${line} (${skipped} more like it since the last line)`
            );
    });
};

/** The log of `haumea serve` for this environment: the plain console, or the raw lines when they are asked for. */
export const ServeLog = (env: Readonly<Record<string, string | undefined>>) => {
    const raw = rawLog(env);

    if (raw === undefined) return Logger.layer([plainLogger()]);

    return raw === "debug"
        ? Layer.succeed(References.MinimumLogLevel, "Debug")
        : Layer.empty;
};
