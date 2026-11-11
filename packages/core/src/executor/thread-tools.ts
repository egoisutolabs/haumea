// The Thread tools of a Ticket's agent: read its conversations, give back a message, drop or follow a Thread.
import { Effect, Schema } from "effect";
import { errorOutput, textOutput, type AgentTool } from "../agent/tool.ts";
import { describeThread } from "../agent/views.ts";
import type { Store } from "../core/ports.ts";
import type { EngineCalls } from "./engine-calls.ts";
import {
    FOLLOW_TOOL,
    HANDBACK_TOOL,
    hostTool,
    THREAD_TOOL,
    UNRELATED_TOOL,
    type HostSession,
} from "./host-tool.ts";

const HandbackArgs = Schema.Struct({
    trigger_id: Schema.String,
    reason: Schema.String,
});

const UnrelatedArgs = Schema.Struct({
    thread_key: Schema.String,
    reason: Schema.String,
});

const FollowArgs = Schema.Struct({ thread_key: Schema.String });

/** The Thread tools of a session. The agent reads only its own Ticket's Threads, as in dsh. */
export const threadTools = (
    session: HostSession,
    calls: EngineCalls["Service"],
    store: Store["Service"]
): ReadonlyArray<AgentTool> => [
    {
        name: THREAD_TOOL,
        description:
            "Read the recent messages of this Ticket's conversations, and the host's decisions on them, with the reasons (not those about other Tickets). Use it when a person refers to an earlier message.",
        parameters: { type: "object", properties: {} },
        readOnlyHint: true,
        run: () =>
            Effect.forEach(session.ticket.threads, (key) =>
                describeThread(store, key, session.ticket.id)
            ).pipe(Effect.map((parts) => textOutput(parts.join("\n\n")))),
    },
    hostTool({
        name: HANDBACK_TOOL,
        description:
            "Give back one message (a person's, a bot's, or an event) that is outside this Ticket's scope, or that belongs to other work. The host routes it again. Use it one time for each message. The message that opened this Ticket cannot be given back: if that work is not this Ticket's, report dropped.",
        parameters: {
            type: "object",
            properties: {
                trigger_id: {
                    type: "string",
                    description: "The message id, as haumea_thread shows it.",
                },
                reason: { type: "string" },
            },
            required: ["trigger_id", "reason"],
        },
        args: HandbackArgs,
        call: (args) =>
            calls.handback(session.ticket.id, args.trigger_id, args.reason),
        answer: (queued) =>
            queued
                ? textOutput("Handed back. The host routes the message again.")
                : textOutput(
                      "Not routed again: another Ticket still owns the message, this Ticket does not own it, or it is the message that opened this Ticket (report dropped if that work is not this Ticket's)."
                  ),
        usage: "haumea_handback needs a trigger_id and a reason.",
    }),
    hostTool({
        name: UNRELATED_TOOL,
        description:
            "Drop a conversation that the host attached to this Ticket, when it is not related. Its messages that this Ticket owns go back to the host. You cannot drop the conversation the Ticket started on.",
        parameters: {
            type: "object",
            properties: {
                thread_key: { type: "string" },
                reason: { type: "string" },
            },
            required: ["thread_key", "reason"],
        },
        args: UnrelatedArgs,
        call: (args) =>
            calls.unrelated(session.ticket.id, args.thread_key, args.reason),
        answer: (done) =>
            done
                ? textOutput(
                      "Dropped. You get no more messages from that conversation."
                  )
                : errorOutput(
                      "Not dropped: this is not an attached conversation of this Ticket."
                  ),
        usage: "haumea_thread_unrelated needs a thread_key and a reason.",
    }),
    hostTool({
        name: FOLLOW_TOOL,
        description:
            "Follow a related conversation for context, such as `datadog:monitor:<id>` for an alert. Its new messages come to you marked as context. They are information, not requests to this Ticket. Drop it with haumea_thread_unrelated.",
        parameters: {
            type: "object",
            properties: { thread_key: { type: "string" } },
            required: ["thread_key"],
        },
        args: FollowArgs,
        call: (args) => calls.follow(session.ticket.id, args.thread_key),
        answer: (done) =>
            done
                ? textOutput(
                      "Following. New messages there come to you as context."
                  )
                : errorOutput(
                      "Not followed: the Ticket ended, or it has this conversation already."
                  ),
        usage: "haumea_thread_follow needs a thread_key.",
    }),
];
