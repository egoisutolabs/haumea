// The shape of the configuration file: every key haumea knows. A key that the schema does not know is an error.
import { Destination } from "../core/models/destination.ts";
import { Schema } from "effect";
import { Schedule } from "../core/models/schedule.ts";
import { Service } from "../core/models/service.ts";
import { PolicyConfig } from "../core/policy/config.ts";
import { McpServers } from "../tools/mcp-servers.ts";

/** A Source instance: which registered kind runs it, and the kind's own settings. */
export const SourceEntry = Schema.Struct({
    kind: Schema.String,
    enabled: Schema.optionalKey(Schema.Boolean),
    settings: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
});

export type SourceEntry = typeof SourceEntry.Type;

/** The bounds of one assessment's time, in seconds (dsh's): shorter gives no model the time, longer holds a batch. */
export const EVAL_TIMEOUT_SECONDS = { min: 30, max: 600 };

/** The most agent runs at one time (dsh's bound). */
export const MAX_WORKERS = 16;

/** How candidates are assessed. The Engine checks every assessment against the Policy, whatever the choice. */
export const AssessmentSettings = Schema.Struct({
    /** `orchestrator` remembers across conversations; `model` is one stateless call per candidate. */
    implementation: Schema.optionalKey(
        Schema.Literals(["orchestrator", "model"])
    ),
    /** A model name for the assessment, instead of `models.assessor`. */
    model: Schema.optionalKey(Schema.String),
    /** The prompt file of the assessment. */
    prompt: Schema.optionalKey(Schema.String),
    /** How long one assessment can take before its batch goes back to the queue. */
    timeoutSeconds: Schema.optionalKey(
        Schema.Number.check(
            Schema.isInt(),
            Schema.isGreaterThanOrEqualTo(EVAL_TIMEOUT_SECONDS.min),
            Schema.isLessThanOrEqualTo(EVAL_TIMEOUT_SECONDS.max)
        )
    ),
    /** For `model`: how many times to ask again when the answer has no valid assessment. */
    retries: Schema.optionalKey(Schema.Number),
    /** For `orchestrator`: the turn limit and the compaction limits. */
    maxTurns: Schema.optionalKey(Schema.Number),
    maxMessages: Schema.optionalKey(Schema.Number),
    keepMessages: Schema.optionalKey(Schema.Number),
});

export type AssessmentSettings = typeof AssessmentSettings.Type;

/**
 * A limit of the agents: a whole number, 1 or more. A limit of 0 (no worker, no turn, no time) would let haumea
 * accept work that can never run, so the config does not decode with one.
 */
const Count = Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(1)
);

/** The whole configuration. A key that the schema does not know is an error. */
export const HaumeaConfigSchema = Schema.Struct({
    http: Schema.optionalKey(
        Schema.Struct({
            port: Schema.optionalKey(Schema.Number),
            /** The port of the operator's dashboard, on the loopback address only. 0 turns it off. */
            adminPort: Schema.optionalKey(Schema.Number),
        })
    ),
    /**
     * Where the spans, the log lines and the metrics go besides stdout: the base URL of an OpenTelemetry collector
     * (it gets `/v1/traces`, `/v1/logs` and `/v1/metrics` below it), and the headers it wants, such as a key.
     */
    observability: Schema.optionalKey(
        Schema.Struct({
            otlp: Schema.optionalKey(
                Schema.Struct({
                    url: Schema.String,
                    headers: Schema.optionalKey(
                        Schema.Record(Schema.String, Schema.String)
                    ),
                })
            ),
        })
    ),
    state: Schema.optionalKey(
        Schema.Struct({
            path: Schema.String,
            /**
             * Remove the Journal (transcript and tool results) of a Ticket this many days after it ended. Not set:
             * nothing is ever removed.
             */
            keepDays: Schema.optionalKey(
                Schema.Number.check(Schema.isGreaterThanOrEqualTo(1))
            ),
        })
    ),
    models: Schema.Struct({
        url: Schema.String,
        apiKey: Schema.String,
        worker: Schema.String,
        assessor: Schema.String,
    }),
    assessment: Schema.optionalKey(AssessmentSettings),
    agents: Schema.optionalKey(
        Schema.Struct({
            maxWorkers: Schema.optionalKey(
                Count.check(Schema.isLessThanOrEqualTo(MAX_WORKERS))
            ),
            maxTurns: Schema.optionalKey(Count),
            /** The most characters of one tool result that an agent's history keeps. */
            maxResultChars: Schema.optionalKey(Count),
            /** Compact an agent's history when a request would carry more tokens than this. */
            compactAtTokens: Schema.optionalKey(Count),
            /** How many tokens of the newest messages a compaction keeps as they are. */
            keepTokens: Schema.optionalKey(Count),
            prompt: Schema.optionalKey(Schema.String),
            /** The limits of `haumea_code` scripts (pi's code mode). */
            code: Schema.optionalKey(
                Schema.Struct({
                    timeoutSeconds: Schema.optionalKey(Count),
                    maxTimeoutSeconds: Schema.optionalKey(Count),
                    maxCalls: Schema.optionalKey(Count),
                    maxOutputChars: Schema.optionalKey(Count),
                })
            ),
            /** The limits of a `haumea_delegate` helper. */
            delegate: Schema.optionalKey(
                Schema.Struct({
                    maxTurns: Schema.optionalKey(Count),
                    timeoutSeconds: Schema.optionalKey(Count),
                    maxOutputChars: Schema.optionalKey(Count),
                })
            ),
        })
    ),
    sources: Schema.Record(Schema.String, SourceEntry),
    /**
     * Plugins that add Source kinds: a file (relative to the config) or a package installed next to the config.
     * Every file in `plugins/` next to the config is loaded without being named here.
     */
    plugins: Schema.optionalKey(Schema.Array(Schema.String)),
    policy: PolicyConfig,
    mcp: Schema.optionalKey(McpServers),
    /** The services the team maintains: their code, monitors, jobs and people (the catalog, `app/catalog.ts`). */
    services: Schema.optionalKey(Schema.Array(Service)),
    /**
     * Conversations outside a Ticket's own where its agent may ask people for help (`haumea_reach_out`), such as
     * the DevOps channel. A destination is used only when a tool rule of the Policy names `outreach:<id>`.
     */
    destinations: Schema.optionalKey(Schema.Array(Destination)),
    /** The directory of the stored scripts (`haumea_run_script`), reviewed like code. */
    scripts: Schema.optionalKey(Schema.Struct({ path: Schema.String })),
    /** Crons that make Triggers of the `schedule` Source (design part C). */
    schedules: Schema.optionalKey(Schema.Array(Schedule)),
});

export type HaumeaConfigValue = typeof HaumeaConfigSchema.Type;
