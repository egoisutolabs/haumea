// The `/health` route of the public port: what a liveness probe reads of the health board.
import { Effect } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { HealthBoard } from "./core/health.ts";

// For a liveness probe: 503 only while a part of haumea itself does not run (`error`), with the names of those
// parts. A fault that a restart does not repair (`degraded`: a tool server that is down, work that keeps failing)
// answers 200 and names it, so a probe does not restart haumea in a loop. The details are on the operator's
// dashboard, not on this public port.
export const Health = HttpRouter.add(
    "GET",
    "/health",
    Effect.gen(function* () {
        const board = Object.entries(yield* (yield* HealthBoard).all);

        const named = (state: "error" | "degraded") =>
            board
                .filter(([, entry]) => entry.state === state)
                .map(([name]) => name);

        const failed = named("error");
        const degraded = named("degraded");

        if (failed.length > 0)
            return HttpServerResponse.text(`failed: ${failed.join(", ")}`, {
                status: 503,
            });

        return HttpServerResponse.text(
            degraded.length === 0 ? "ok" : `degraded: ${degraded.join(", ")}`
        );
    })
);
