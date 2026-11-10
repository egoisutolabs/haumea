// What `haumea source add` writes for each kind of Source: its settings with the secrets as `env:NAME`, and its
// part of the Policy. A person changes the rest in the file.
import { OPERATOR } from "@haumea/core/sources/console.ts";
import type { SourcePolicy } from "@haumea/core/core/policy/config.ts";
import type { Fields } from "./setup-file.ts";

export interface SourceStart {
    readonly settings: Fields;
    readonly policy: SourcePolicy;
    /** True when people write on it: someone must be on its allowed list before it is of use. */
    readonly people: boolean;
    /** What the person does outside haumea, such as where to point a webhook. `<route>` is the Source's route. */
    readonly next: string;
}

const part = (admission: SourcePolicy["admission"] = {}): SourcePolicy => ({
    allowed: [],
    bots: [],
    admission,
});

/** Events of a machine: no person sends them, so a rule of the Policy decides the work (an inferred Mandate). */
const events = (row: string) =>
    part({ [row]: { unlistedUnaddressed: "inferred" } });

/** The kinds, each as a function of the secret-name prefix of the instance (`OPS` for the Source `ops`). */
const KINDS = {
    teams: (prefix) => ({
        settings: {
            appId: `env:${prefix}_APP_ID`,
            appPassword: `env:${prefix}_APP_PASSWORD`,
            tenantId: `env:${prefix}_TENANT_ID`,
        },
        policy: part(),
        people: true,
        next: "Set the messaging endpoint of the Azure Bot to <route>.",
    }),
    github: (prefix) => ({
        settings: {
            webhookSecret: `env:${prefix}_WEBHOOK_SECRET`,
            auth: { type: "token", token: `env:${prefix}_TOKEN` },
            login: `env:${prefix}_LOGIN`,
        },
        policy: events("ci"),
        people: true,
        next: "Add a webhook to the repository with the URL <route>, the content type JSON and the secret.",
    }),
    datadog: (prefix) => ({
        settings: { secret: `env:${prefix}_SECRET` },
        policy: events("monitors"),
        people: false,
        next: "Add a webhook in Datadog with the URL <route> and the header x-haumea-token.",
    }),
    webhook: (prefix) => ({
        settings: {
            secret: `env:${prefix}_SECRET`,
            thread: "{thread}",
            text: "{text}",
        },
        policy: events("events"),
        people: false,
        next: "Send JSON to <route> with the header x-haumea-token. Change `thread` and `text` in the config to the fields of your events.",
    }),
    console: () => ({
        settings: {},
        policy: {
            ...part(),
            allowed: [{ id: OPERATOR, name: "The person at the dashboard" }],
        },
        people: false,
        next: "Talk to haumea in the dashboard (Ask).",
    }),
} satisfies Readonly<Record<string, (prefix: string) => SourceStart>>;

/** The names of the kinds haumea has itself. */
export const KIND_NAMES: ReadonlyArray<string> = Object.keys(KINDS);

/**
 * How an instance of `kind` starts. A kind haumea does not have is a plugin's: it gets no settings, and
 * `haumea doctor` says whether the plugin is there and what its settings must be.
 */
export const startOf = (kind: string, prefix: string): SourceStart =>
    new Map(Object.entries(KINDS)).get(kind)?.(prefix) ?? {
        settings: {},
        policy: events("events"),
        people: true,
        next: `"${kind}" is a plugin's kind: put its settings in the config, then run \`haumea doctor\`. Its route is <route>.`,
    };
