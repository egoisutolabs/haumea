// `haumea_reach_out`: ask people outside the Ticket's own conversations for help, such as the DevOps channel. The agent
// names a destination of the config and writes the message; the host decides whether it goes. An outreach is a tool
// call of its own (`outreach:<id>`) under the Policy, as a stored script is: with no tool rule it does not run,
// `confirm` asks a person first, and a Ticket that nobody asked for never writes without that question. An allowed
// message is stored and its Thread followed while the session still owns the Ticket.
import { Effect, Option, Schema } from "effect";
import { errorOutput, textOutput, type AgentTool } from "../agent/tool.ts";
import {
    type Destination,
    outreachToolName,
} from "../core/models/destination.ts";
import type { Outbox } from "../core/ports.ts";
import type { Journal } from "../agent/journal.ts";
import type { LoopHooks, ToolCall } from "../agent/loop.ts";
import type { EngineCalls } from "./engine-calls.ts";
import { NOT_OWNER, type HostSession, REACH_OUT_TOOL } from "./host/tool.ts";
import {
    outreachMessage,
    limitProblem,
    OUTREACH_CHARS,
} from "./outreach-rules.ts";

/** Record an approved outreach under the session's ownership check. */
export const outreachSend = (deps: {
    readonly session: HostSession;
    readonly outbox: Outbox["Service"];
    readonly calls: EngineCalls["Service"];
}) => {
    const { session, outbox, calls } = deps;

    // The message is stored only while this run still owns the Ticket, the check and the store in one
    // transaction: the wait for an approval may be long, and a stop may come in it.
    const send = (destination: Destination, text: string, callId: string) =>
        calls.owned(
            session.ticket.id,
            session.assignmentId,
            errorOutput(`Not sent: ${NOT_OWNER}`),
            sending(destination, text, callId)
        );

    const sending = (destination: Destination, text: string, callId: string) =>
        Effect.gen(function* () {
            // The call id makes the message id: a call that runs again sends nothing a second time.
            yield* outbox.send({
                id: `${session.ticket.id}:outreach:${callId}`,
                channel: destination.channel,
                text: outreachMessage(session.ticket, text),
                purpose: "attention",
                ticketId: session.ticket.id,
            });

            if (destination.thread === undefined)
                return textOutput(
                    `Sent to ${destination.id}. You will not see answers that people write there: your message should say where to answer. Say in your Report that you reached out, and to whom.`
                );

            yield* calls.follow(session.ticket.id, destination.thread);

            return textOutput(
                `Sent to ${destination.id}. What people write there now reaches you as context. Say in your Report that you reached out, and to whom.`
            );
        });

    return send;
};

const Args = Schema.Struct({
    destination: Schema.String,
    text: Schema.String,
});

/** The outreach tool of a session. With no destination in the config the agent has no such tool. */
export const reachOutTools = (deps: {
    readonly session: HostSession;
    readonly hooks: LoopHooks;
    readonly destinations: ReadonlyArray<Destination>;
    readonly journal: Journal["Service"];
    readonly outbox: Outbox["Service"];
    readonly calls: EngineCalls["Service"];
}): ReadonlyArray<AgentTool> => {
    const { session, hooks, destinations, journal } = deps;

    if (destinations.length === 0) return [];

    const send = outreachSend(deps);

    return [
        {
            name: REACH_OUT_TOOL,
            description:
                "Ask people outside this conversation for help, when the work needs someone the people here cannot stand in for. The destinations are listed in the system prompt. Write a message that stands alone: what is wrong, what you found with its evidence, and what you need from them. The host may ask a person here to approve it first, and it limits how often you can write.",
            parameters: {
                type: "object",
                properties: {
                    destination: {
                        type: "string",
                        description: "The destination's id, as listed.",
                    },
                    text: {
                        type: "string",
                        description: `The message, at most ${OUTREACH_CHARS} characters.`,
                    },
                },
                required: ["destination", "text"],
            },
            readOnlyHint: false,
            run: (rawArgs, call) =>
                Effect.gen(function* () {
                    const decoded = Schema.decodeUnknownOption(Args)(rawArgs);

                    if (Option.isNone(decoded))
                        return errorOutput(
                            "haumea_reach_out needs a destination and a text."
                        );

                    const text = decoded.value.text.trim();

                    const destination = destinations.find(
                        (entry) => entry.id === decoded.value.destination
                    );

                    if (destination === undefined)
                        return errorOutput(
                            `No destination is named "${decoded.value.destination}". The system prompt lists them: ${destinations.map((entry) => entry.id).join(", ")}.`
                        );

                    if (text === "" || text.length > OUTREACH_CHARS)
                        return errorOutput(
                            `The text has 1 to ${OUTREACH_CHARS} characters.`
                        );

                    // The limits come before the question to a person: nobody approves what cannot go anyway.
                    const problem = yield* limitProblem(
                        journal,
                        session.ticket,
                        destination,
                        destinations
                    );

                    if (problem !== undefined)
                        return errorOutput(`Not sent: ${problem}.`);

                    const outer = call?.id ?? `outreach:${Date.now()}`;

                    // The outreach is one tool call of its own: the session's hooks authorize and record it.
                    const asCall: ToolCall = {
                        id: outer,
                        name: outreachToolName(destination.id),
                        args: { text },
                    };

                    const asTool: AgentTool = {
                        name: asCall.name,
                        description: destination.description,
                        parameters: { type: "object", properties: {} },
                        readOnlyHint: false,
                        run: () => send(destination, text, outer),
                    };

                    const permission = yield* hooks.beforeToolCall(
                        asCall,
                        asTool
                    );

                    if (!permission.allowed)
                        return errorOutput(`Not sent: ${permission.reason}`);

                    return yield* hooks.runTool(asCall, asTool);
                }),
        },
    ];
};
