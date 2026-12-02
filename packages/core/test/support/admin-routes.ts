// Serves one family of the dashboard's routes to a test, through the real guard and without a socket.
import { Effect, Layer, type Context } from "effect";
import { HttpRouter } from "effect/http";
import { MARKER } from "../../src/admin/guard.ts";

/** The port the test's dashboard says it listens on. */
export const PORT = 3979;

/**
 * Serve `routes` on the services of `context`. `call` answers the status and the decoded JSON. `body` is the text
 * a POST sends as it is, so a test can send one that is no JSON.
 */
export const served = <R>(
    routes: Layer.Layer<never, never, R | HttpRouter.HttpRouter>,
    context: Context.Context<R>
) =>
    Effect.gen(function* () {
        const { handler, dispose } = HttpRouter.toWebHandler(
            // SAFETY: the context holds every service the routes read; the router is the handler's own.
            routes.pipe(Layer.provide(Layer.succeedContext(context))) as never,
            { disableLogger: true }
        );

        yield* Effect.addFinalizer(() => Effect.promise(() => dispose()));

        return (path: string, method: "GET" | "POST" = "GET", body?: string) =>
            Effect.promise(async () => {
                const headers = new Headers({ host: `localhost:${PORT}` });

                // An action carries the marker of the dashboard's own page.
                if (method === "POST") headers.set(MARKER, "1");

                const init: RequestInit = { method, headers };

                if (body !== undefined) init.body = body;

                const response = await handler(
                    new Request(`http://localhost:${PORT}${path}`, init)
                );

                const text = await response.text();

                // A refusal of the router has no body. The test reads the fields it checks.
                return {
                    status: response.status,
                    body: JSON.parse(text === "" ? "{}" : text),
                };
            });
    });
