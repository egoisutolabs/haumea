// Owns checks of the removal of a Lesson that a person can take back.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { lessonUndoRoutes } from "../../src/admin/lesson-undo.ts";
import {
    type Lesson,
    Lessons,
    LESSONS_KEPT,
    MemoryLessons,
} from "../../src/core/lessons.ts";
import { PORT, served } from "../support/admin-routes.ts";

const lesson = (id: string, at: number): Lesson => ({
    id,
    text: `fact ${id}`,
    source: "teams",
    ticketId: "k-m1",
    by: "Ada",
    at,
});

const setup = Effect.gen(function* () {
    const context = yield* Layer.build(MemoryLessons);

    return {
        call: yield* served(lessonUndoRoutes(PORT), context),
        lessons: yield* Effect.provideContext(Lessons, context),
    };
});

describe("The removal of a Lesson in the dashboard", () => {
    it.effect("puts a removed Lesson back as it was, in its old place", () =>
        Effect.gen(function* () {
            const { call, lessons } = yield* setup;

            yield* lessons.save(lesson("l1", 1));
            yield* lessons.save(lesson("l2", 2));

            expect(
                (yield* call("/api/lesson/set-aside?id=l1", "POST")).body
            ).toEqual({ done: true, undo: true });
            expect((yield* lessons.all).map((each) => each.id)).toEqual(["l2"]);

            expect(
                (yield* call("/api/lesson/restore?id=l1", "POST")).body
            ).toEqual({ done: true });
            expect(yield* lessons.all).toEqual([
                lesson("l1", 1),
                lesson("l2", 2),
            ]);
            // One removal is taken back one time.
            expect(
                (yield* call("/api/lesson/restore?id=l1", "POST")).body
            ).toMatchObject({ done: false });
        })
    );

    it.effect(
        "brings back only a Lesson that it removed: a person writes none",
        () =>
            Effect.gen(function* () {
                const { call, lessons } = yield* setup;

                expect(
                    (yield* call("/api/lesson/restore?id=made-up", "POST")).body
                ).toMatchObject({ done: false, why: /no longer has/ });
                expect(
                    (yield* call("/api/lesson/set-aside?id=made-up", "POST"))
                        .body
                ).toEqual({ done: false, why: "No such Lesson." });
                expect(yield* lessons.all).toEqual([]);
            })
    );

    it.effect("says so when the Lessons filled up since the removal", () =>
        Effect.gen(function* () {
            const { call, lessons } = yield* setup;

            yield* lessons.save(lesson("l0", 0));
            yield* call("/api/lesson/set-aside?id=l0", "POST");

            for (let index = 1; index <= LESSONS_KEPT; index += 1)
                yield* lessons.save(lesson(`l${index}`, index));

            expect(
                (yield* call("/api/lesson/restore?id=l0", "POST")).body
            ).toMatchObject({ done: false, why: /full/ });
        })
    );
});
