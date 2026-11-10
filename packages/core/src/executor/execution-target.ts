// The execution effects by name, and the Ticket and Assignment that one of them is for, as its payload.
import { Effect, Schema } from "effect";
import { EffectFailed } from "../core/effects.ts";

/** Launch a pending Assignment. The key is the Assignment id. */
export const LAUNCH = "launch";

/** Hand a Ticket's undelivered Inputs to its running Assignment. The key is the Ticket id. */
export const DELIVERY = "delivery";

/** End the run of an Assignment that ended. The key is the Assignment id. */
export const HALT = "halt";

const Target = Schema.fromJsonString(
    Schema.Struct({ ticketId: Schema.String, assignmentId: Schema.String })
);

/** The payload of an effect for the Assignment. */
export const encode = (ticketId: string, assignmentId: string) =>
    Schema.encodeEffect(Target)({ ticketId, assignmentId }).pipe(Effect.orDie);

/** The Ticket and the Assignment of a payload. A payload that does not decode fails the effect. */
export const target = (payload: string) =>
    Schema.decodeEffect(Target)(payload).pipe(
        Effect.mapError((error) => new EffectFailed({ message: String(error) }))
    );
