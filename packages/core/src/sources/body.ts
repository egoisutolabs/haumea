// The size limit of a request body. A route reads the body before or while it checks who sent it, so without a
// limit anyone who reaches the port could make haumea hold a body of any size in memory.
import { ByteSize, Effect } from "effect";
import { HttpIncomingMessage } from "effect/http";

/** The most bytes of one request body. A GitHub event of a large pull request is under one megabyte. */
export const MAX_BODY_BYTES = 5 * 1024 * 1024;

/** `handler`, with each read of the request body refused once it is over the limit. */
export const bodyLimited = <A, E, R>(
    handler: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> =>
    Effect.provideService(
        handler,
        HttpIncomingMessage.MaxBodySize,
        ByteSize.bytes(MAX_BODY_BYTES)
    );
