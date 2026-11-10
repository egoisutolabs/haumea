// References to things a Source owns: who sent an event, and where a reply goes.
import { Schema } from "effect";

/** The sender of a Trigger in its Source's own identity. An empty `id` is a senderless event, such as an alert. */
export const ActorRef = Schema.Struct({
    source: Schema.String,
    id: Schema.String,
    human: Schema.Boolean,
    name: Schema.optionalKey(Schema.String),
});

export type ActorRef = typeof ActorRef.Type;

/** A write address on a Source, such as one Teams conversation thread. The Source owns the address format. */
export const ChannelRef = Schema.Struct({
    source: Schema.String,
    address: Schema.String,
});

export type ChannelRef = typeof ChannelRef.Type;
