// The Lessons in the operator's dashboard: what haumea keeps for later Tickets, each with where it came from, and
// a person's removal of one. A person does not write a Lesson here: the team's standing instructions are the rules
// of the Policy and the prompts.
import { Effect, Layer } from "effect";
import { Lessons, LESSONS_KEPT } from "../core/lessons.ts";
import { outcome, routesOn } from "./route.ts";

/** The routes, for a dashboard that listens on `port`. */
export const lessonRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const lessons = yield* Lessons;
            const route = routesOn(port);

            return Layer.mergeAll(
                route("GET", "/api/lessons", () =>
                    Effect.map(lessons.all, (all) => ({
                        // Newest first: a person looks for what was just kept.
                        lessons: [...all].reverse(),
                        limit: LESSONS_KEPT,
                    }))
                ),
                route("POST", "/api/lesson/remove", (query) =>
                    Effect.gen(function* () {
                        const id = query.get("id") ?? "";
                        const removed = yield* lessons.remove(id);

                        if (removed)
                            yield* Effect.logInfo("lesson removed", {
                                lesson: id,
                                by: "operator",
                            });

                        return outcome(removed, "No such Lesson.");
                    })
                )
            );
        })
    );
