// The removal of a Lesson that a person can take back: the dashboard removes a Lesson here, and this process
// keeps what it removed, so one more request puts the same Lesson back. A person still writes no Lesson: only a
// Lesson that an agent saved and this process removed can come back, with its text and origin unchanged.
import { Effect, Layer, Ref } from "effect";
import { type Lesson, Lessons } from "../core/lessons.ts";
import { outcome, routesOn } from "./route.ts";

/** How many removed Lessons the process keeps for an undo. The oldest leaves first; a restart forgets them all. */
export const REMOVED_KEPT = 20;

/** The routes, for a dashboard that listens on `port`. */
export const lessonUndoRoutes = (port: number) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const lessons = yield* Lessons;
            const removed = yield* Ref.make<ReadonlyArray<Lesson>>([]);
            const route = routesOn(port);

            return Layer.mergeAll(
                // Remove a Lesson and keep it for `restore`. `undo` says that this process can put it back.
                route("POST", "/api/lesson/set-aside", (query) =>
                    Effect.gen(function* () {
                        const id = query.get("id") ?? "";

                        const lesson = (yield* lessons.all).find(
                            (each) => each.id === id
                        );

                        if (
                            lesson === undefined ||
                            !(yield* lessons.remove(id))
                        )
                            return outcome(false, "No such Lesson.");

                        yield* Ref.update(removed, (all) =>
                            [
                                ...all.filter((each) => each.id !== id),
                                lesson,
                            ].slice(-REMOVED_KEPT)
                        );
                        yield* Effect.logInfo("lesson removed", {
                            lesson: id,
                            by: "operator",
                        });

                        return { done: true, undo: true };
                    })
                ),
                route("POST", "/api/lesson/restore", (query) =>
                    Effect.gen(function* () {
                        const id = query.get("id") ?? "";

                        const lesson = (yield* Ref.get(removed)).find(
                            (each) => each.id === id
                        );

                        if (lesson === undefined)
                            return outcome(
                                false,
                                "haumea no longer has this Lesson: it started again since the removal, or the Lesson was not removed here."
                            );

                        const saved = yield* lessons.save(lesson);

                        if (saved === "full")
                            return outcome(
                                false,
                                "The Lessons are full. Remove one, then bring this one back."
                            );

                        yield* Ref.update(removed, (all) =>
                            all.filter((each) => each.id !== id)
                        );
                        yield* Effect.logInfo("lesson restored", {
                            lesson: id,
                            by: "operator",
                        });

                        return outcome(true, "");
                    })
                )
            );
        })
    );
