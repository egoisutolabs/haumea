// A destination: a conversation outside a Ticket's own where its agent may ask people for help, such as the DevOps
// channel. The config names it; a tool rule of the Policy (`outreach:<id>`) says whether the agent may write there.
import { Schema } from "effect";
import { ChannelRef } from "./refs.ts";

export const Destination = Schema.Struct({
    id: Schema.String.check(
        Schema.isPattern(/^[a-z][a-z0-9-]{0,31}$/)
    ).annotate({
        description:
            "The name the agent and the tool rule outreach:<id> use: lower-case letters, digits and -.",
    }),
    description: Schema.String.annotate({
        description:
            "Who is there and when to write to them. The agent decides from this line.",
    }),
    channel: ChannelRef.annotate({
        description: "Where the message goes: a Source and an address of it.",
    }),
    // After an outreach the Ticket follows this Thread, so that the answers reach its agent as context.
    thread: Schema.optionalKey(
        Schema.String.annotate({
            description:
                "The Thread key of that conversation, when all its messages have one key, as in a group chat.",
        })
    ),
});

export type Destination = typeof Destination.Type;

/** The tool name an outreach runs under, for the Policy's tool rules: `outreach:<id>`. */
export const outreachToolName = (id: string): string => `outreach:${id}`;
