// The config fields, their descriptions and their value bounds, with the model endpoint and model selection settings
// and the telemetry collector settings.
import { isIP } from "node:net";
import { Schema } from "effect";
import { Destination } from "../../core/models/destination.ts";
import { Schedule } from "../../core/models/schedule.ts";
import { Service } from "../../core/models/service.ts";
import { PolicyConfig } from "../../core/policy/config.ts";
import { DisabledPlugins } from "../../plugins/files.ts";
import { PluginTrust } from "../../plugins/trust.ts";
import { McpServers } from "../../tools/mcp/servers.ts";

const optional = <S extends Schema.Top>(schema: S, description: string) =>
    Schema.optionalKey(schema.annotate({ description }));

// A description on a plain number, or on a text with a check of its own, does not reach the JSON Schema, so it goes
// on the key (`json-schema.ts` lifts it).
const optionalOnKey = <S extends Schema.Top>(schema: S, description: string) =>
    Schema.optionalKey(schema).annotateKey({ description });

/** The gateway credentials and default models for workers and assessments. */
export const ModelSettings = Schema.Struct({
    url: Schema.String.annotate({
        description:
            "Address of the model endpoint that speaks the OpenAI chat completions API, such as https://litellm.example/v1.",
    }),
    apiKey: Schema.String.annotate({
        description:
            "Key for the model endpoint. Use env:NAME to read it from the secrets file.",
    }),
    worker: Schema.String.annotate({
        description: "Worker model id on the main endpoint, or plugin:<name>.",
    }),
    assessor: Schema.String.annotate({
        description:
            "Assessor model id on the main endpoint, or plugin:<name>.",
    }),
});

/** Collector endpoint and request headers for telemetry exports. */
export const ObservabilitySettings = Schema.Struct({
    otlp: optional(
        Schema.Struct({
            url: Schema.String.annotate({
                description:
                    "Base URL of the collector, such as http://localhost:4318.",
            }),
            headers: optional(
                Schema.Record(Schema.String, Schema.String),
                "Headers sent with each export, such as an API key."
            ),
        }),
        "The OTLP collector that gets traces, logs and metrics. Omit to export nothing."
    ),
}).annotate({
    description:
        "OpenTelemetry collector base URL and headers for traces, logs and metrics.",
});

/** A Source instance and the settings of its registered kind. */
export const SourceEntry = Schema.Struct({
    kind: Schema.String.annotate({
        description:
            "The Source kind, such as teams, github, datadog, webhook or console.",
    }),
    enabled: optional(Schema.Boolean, "Whether this Source runs."),
    settings: optional(
        Schema.Record(Schema.String, Schema.Json),
        "The settings of this Source. Its kind says which settings exist."
    ),
});

/** A decoded Source instance. */
export type SourceEntry = typeof SourceEntry.Type;

/** The time bounds of one assessment, in seconds. */
export const EVAL_TIMEOUT_SECONDS = { min: 30, max: 600 };

/** The most agent runs at one time. */
export const MAX_WORKERS = 16;

// Retries may be zero. Work limits must leave room for at least one unit.
const Retries = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** The highest port of TCP. */
export const MAX_PORT = 65_535;

// A port is a whole number that a listener can open. The words are the mistake a person reads, the same for a
// fraction and for a number out of the bounds.
const port = (minimum: number, message: string) =>
    Schema.Number.check(
        Schema.isInt({ message }),
        Schema.isBetween({ minimum, maximum: MAX_PORT }, { message })
    );

const Port = port(1, `a whole number from 1 to ${MAX_PORT}`);

const PortOrOff = port(
    0,
    `a whole number from 1 to ${MAX_PORT}, or 0 for no dashboard`
);

const HOST_WORDS =
    "an IP address of this machine, such as 127.0.0.1, or 0.0.0.0 for every address";

// The address a listener binds. A name such as `localhost` is not taken: what it resolves to differs by machine.
const Host = Schema.String.check(
    Schema.makeFilter((value) => isIP(value) !== 0, { message: HOST_WORDS })
);

const EvalTimeout = Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(EVAL_TIMEOUT_SECONDS.min),
    Schema.isLessThanOrEqualTo(EVAL_TIMEOUT_SECONDS.max)
);

/** How candidates are assessed. The Engine still checks the Policy. */
export const AssessmentSettings = Schema.Struct({
    implementation: optional(
        Schema.Literals(["orchestrator", "model"]),
        "Orchestrator remembers conversations; model makes one stateless call."
    ),
    model: optional(
        Schema.String,
        "Override models.assessor: a main-endpoint model id or plugin:<name>."
    ),
    prompt: optional(Schema.String, "The assessment prompt file."),
    timeoutSeconds: optional(EvalTimeout, "Batch timeout in seconds."),
    retries: optional(Retries, "Invalid model answer retries. Zero disables."),
    maxTurns: optional(Count, "The orchestrator turn limit."),
    maxMessages: optional(Count, "Compact above this message count."),
    keepMessages: optional(Count, "Recent messages kept in compaction."),
});

/** Decoded assessment settings. */
export type AssessmentSettings = typeof AssessmentSettings.Type;

/** The whole configuration. Decoding refuses keys it does not know. */
export const HaumeaConfigSchema = Schema.Struct({
    $schema: optional(Schema.String, "JSON Schema for editors."),
    http: optional(
        Schema.Struct({
            port: optionalOnKey(
                Port,
                "Port of the Source routes, /health and /ready. The default is 3978."
            ),
            host: optionalOnKey(
                Host,
                "Address the port of the Sources listens on. Omitted, it listens on every address of this machine, which a container needs to publish the port. 127.0.0.1 takes requests from this computer only, such as from a proxy on it. The dashboard is always on 127.0.0.1."
            ),
            adminPort: optionalOnKey(
                PortOrOff,
                "Loopback dashboard port. The default is 3979. Zero turns it off."
            ),
        }),
        "The two ports haumea listens on, and the address of the Sources' port."
    ),
    observability: Schema.optionalKey(ObservabilitySettings),
    state: optional(
        Schema.Struct({
            path: Schema.String.annotate({
                description:
                    "File of the state database, relative to the config file. The default is state/haumea.db.",
            }),
            keepDays: optionalOnKey(
                // A finite number: the texts "Infinity" and "NaN" are no number of days, and "forever" is no key.
                Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)),
                "Remove ended Tickets' journals after this many days. Omit to keep forever."
            ),
        }),
        "Where haumea keeps its Tickets, Decisions and queues."
    ),
    models: ModelSettings.annotate({
        description: "The model endpoint, its key, and the model of each role.",
    }),
    assessment: optional(
        AssessmentSettings,
        "How haumea judges each message before any work starts."
    ),
    agents: optional(
        Schema.Struct({
            maxWorkers: optional(
                Count.check(Schema.isLessThanOrEqualTo(MAX_WORKERS)),
                `Most agents that work at one time, up to ${MAX_WORKERS}. The default is 3.`
            ),
            maxTurns: optional(
                Count,
                "Most model turns of one agent run. The default is 30."
            ),
            maxResultChars: optional(Count, "Tool result character limit."),
            compactAtTokens: optional(Count, "Token compaction threshold."),
            keepTokens: optional(Count, "Tokens kept in compaction."),
            prompt: optional(
                Schema.String,
                "The agents' prompt file. The default is the bundled worker prompt."
            ),
            code: optional(
                Schema.Struct({
                    timeoutSeconds: optional(
                        Count,
                        "Seconds one script may run when the agent names no time. The default is 120."
                    ),
                    maxTimeoutSeconds: optional(
                        Count,
                        "Most seconds an agent may ask for one script. The default is 1800."
                    ),
                    maxCalls: optional(
                        Count,
                        "Most tool calls one script may make. The default is 50."
                    ),
                    maxOutputChars: optional(
                        Count,
                        "Most characters of a script's output the agent gets. The default is 40000."
                    ),
                }),
                "Limits of haumea_code scripts."
            ),
            delegate: optional(
                Schema.Struct({
                    maxTurns: optional(
                        Count,
                        "Most model turns of one helper. The default is 12."
                    ),
                    timeoutSeconds: optional(
                        Count,
                        "Most seconds one helper may run. The default is 600."
                    ),
                    maxOutputChars: optional(
                        Count,
                        "Most characters of a helper's answer the agent gets. The default is 12000."
                    ),
                }),
                "Limits of a haumea_delegate helper."
            ),
        }),
        "Limits of the agents that do the work of a Ticket."
    ),
    sources: Schema.Record(Schema.String, SourceEntry).annotate({
        description:
            "The Sources, by an id you choose. A Source is one place events come from, such as a Teams bot.",
    }),
    plugins: optional(
        Schema.Array(Schema.String),
        "Plugin files or packages relative to the config. Files in plugins/ load automatically."
    ),
    pluginSettings: optional(
        Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Json)),
        "Settings by plugin name. env:NAME references resolve before each plugin decodes its entry."
    ),
    disabledPlugins: optional(
        DisabledPlugins,
        "Plugins that are installed and switched off. haumea plugin disable writes this list."
    ),
    pluginTrust: optional(
        PluginTrust,
        "Plugin lock checks: off (default), warn, or required before import."
    ),
    policy: PolicyConfig.annotate({
        description:
            "The first Policy: who may start work, the rules, the accept mode and the tool tiers. After the first start the stored Policy holds.",
    }),
    mcp: optional(
        McpServers,
        "The tool servers (MCP) whose tools the agents may call when the Policy allows."
    ),
    services: optional(Schema.Array(Service), "The team service catalog."),
    destinations: optional(
        Schema.Array(Destination),
        "Conversations for help outside a Ticket. Require a Policy tool rule for outreach:<id>."
    ),
    scripts: optional(
        Schema.Struct({
            path: Schema.String.annotate({
                description: "The directory, relative to the config file.",
            }),
        }),
        "Directory of reviewed scripts for haumea_run_script."
    ),
    schedules: optional(Schema.Array(Schedule), "Crons for schedule Triggers."),
}).annotate({
    title: "Haumea configuration",
    description: "The configuration of a team's haumea instance.",
});

/** The decoded configuration. */
export type HaumeaConfigValue = typeof HaumeaConfigSchema.Type;
