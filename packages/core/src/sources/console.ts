// The console Source: the conversation a person has with haumea in the operator's dashboard ("Ask"). It is one more
// Source, not a side door: a message from the dashboard is a Trigger that takes the gate, the Eval, the Approvals and
// the outbox, as a Teams message does. The Policy must list the operator as an allowed person of this Source.
import { Effect, Schema } from "effect";
import type { Trigger } from "../core/models/trigger.ts";
import { defineSource } from "./kind.ts";

/** The kind's name in the config. */
export const CONSOLE = "console";

/** The id of the person at the dashboard: put it in the allowed list of the Source's Policy part. */
export const OPERATOR = "operator";

/** The row of the admission table: a conversation in the dashboard is a direct chat with haumea. */
const ROW = "direct";

const ConsoleSettings = Schema.Struct({
    name: Schema.optionalKey(
        Schema.String.annotate({
            description: "The name the conversation shows for the person.",
        })
    ),
});

/** What the dashboard knows about a message a person sent, or about an answer to an Approval. */
export interface ConsoleInput {
    /** The Source instance id from the config. */
    readonly source: string;
    readonly conversation: string;
    readonly id: string;
    readonly text: string;
    readonly at: string;
    readonly name?: string;
    readonly approval?: Trigger["approval"];
}

/** The Thread of a conversation. */
export const consoleThread = (source: string, conversation: string): string =>
    `${source}:${conversation}`;

/** The Trigger of a person's message in the dashboard: addressed to haumea, from the operator. */
export const consoleTrigger = (input: ConsoleInput): Trigger => {
    const trigger: Trigger = {
        id: `${input.source}:${input.id}`,
        source: input.source,
        threads: [consoleThread(input.source, input.conversation)],
        actor: {
            source: input.source,
            id: OPERATOR,
            human: true,
            name: input.name ?? "Operator",
        },
        addressed: "direct",
        scope: { row: ROW, observed: false },
        text: input.text,
        channels: [{ source: input.source, address: input.conversation }],
        at: input.at,
    };

    return input.approval === undefined
        ? trigger
        : { ...trigger, approval: input.approval };
};

/** The console kind. It has no public route: the dashboard's loopback listener is its intake. */
export const ConsoleKind = defineSource({
    kind: CONSOLE,
    description:
        "The conversation in the operator's dashboard. Its messages come in on the loopback listener only.",
    settings: ConsoleSettings,
    setup: () => ({
        settings: {},
        policy: {
            bots: [],
            admission: {},
            allowed: [{ id: OPERATOR, name: "The person at the dashboard" }],
        },
        people: false,
        next: "Talk to haumea in the dashboard (Ask).",
    }),
    make: (instance) => ({
        // A reply needs no transport: the outbox's stored message is what the dashboard shows.
        channel: Effect.succeed({
            send: () => Effect.void,
            buttons: true,
            maxChars: Number.MAX_SAFE_INTEGER,
        }),
        scope: (row) => ({ listened: row === ROW, observed: false }),
        notes: `${instance.id} (the operator's dashboard): Thread keys are "${instance.id}:<conversation id>". The person there looks after haumea itself.`,
    }),
});
