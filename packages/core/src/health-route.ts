// The two probe routes of the public port, read from the health board: `/health` says whether haumea itself runs
// (liveness), and `/ready` says whether it can do work now (readiness).
import { Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { type Health as PartHealth, HealthBoard } from "./core/health.ts";
import { isModelBoardName } from "./llm/health.ts";

/** What the board says, by state: the names of the parts only. The details are on the operator's dashboard. */
export interface Probe {
    /** The parts of haumea itself that do not run. A restart may repair them. */
    readonly failed: ReadonlyArray<string>;
    /** The parts haumea depends on or owes that do not work. A restart does not repair them. */
    readonly degraded: ReadonlyArray<string>;
    /** The degraded parts without which no work can start: the model of a role. */
    readonly blocking: ReadonlyArray<string>;
}

/** Sort the board's entries for the probes. */
export const probeOf = (board: Readonly<Record<string, PartHealth>>): Probe => {
    const named = (state: PartHealth["state"]) =>
        Object.entries(board).flatMap(([name, entry]) =>
            entry.state === state ? [name] : []
        );

    const degraded = named("degraded");

    return {
        failed: named("error"),
        degraded,
        blocking: degraded.filter(isModelBoardName),
    };
};

const probe = Effect.gen(function* () {
    return probeOf(yield* (yield* HealthBoard).all);
});

// For a liveness probe: 503 only while a part of haumea itself does not run (`error`), with the names of those
// parts. A fault that a restart does not repair (`degraded`: a tool server or a model endpoint that is down, work
// that keeps failing) answers 200 and names it, so a probe does not restart haumea in a loop.
const Live = HttpRouter.add(
    "GET",
    "/health",
    Effect.map(probe, ({ failed, degraded }) =>
        failed.length > 0
            ? HttpServerResponse.text(`failed: ${failed.join(", ")}`, {
                  status: 503,
              })
            : HttpServerResponse.text(
                  degraded.length === 0
                      ? "ok"
                      : `degraded: ${degraded.join(", ")}`
              )
    )
);

/** Where the details are: this public port names the parts only. */
const SEE =
    "The dashboard's Overview shows each part with its cause and what to do.";

// For a monitor or a readiness check: 503 while haumea cannot do work, which is a part of its own that does not
// run, or a model that does not answer. A tool server that is down leaves it ready: the other tools still work.
// Do not put a load balancer's routing on this route: haumea still takes each event while a model is down.
const Ready = HttpRouter.add(
    "GET",
    "/ready",
    Effect.map(probe, ({ failed, degraded, blocking }) => {
        const ready = failed.length + blocking.length === 0;

        return HttpServerResponse.jsonUnsafe(
            {
                ready,
                state:
                    failed.length > 0
                        ? "error"
                        : degraded.length > 0
                          ? "degraded"
                          : "ok",
                failed,
                degraded,
                see: SEE,
            },
            { status: ready ? 200 : 503 }
        );
    })
);

/** The routes `/health` and `/ready`. */
export const Health = Layer.mergeAll(Live, Ready);
