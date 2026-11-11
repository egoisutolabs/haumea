// The Lessons on SQLite: one row for each.
import { Effect, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { Lesson, Lessons, LESSONS_KEPT } from "../../core/lessons.ts";

const LessonJson = Schema.fromJsonString(Lesson);

const Bodies = Schema.Array(Schema.Struct({ body: Schema.String }));

const Count = Schema.Array(Schema.Struct({ n: Schema.Number }));

export const SqliteLessons = Layer.effect(
    Lessons,
    Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;

        const count = (where: "all" | { readonly id: string }) =>
            (where === "all"
                ? sql`SELECT COUNT(*) AS n FROM lesson`
                : sql`SELECT COUNT(*) AS n FROM lesson WHERE id = ${where.id}`
            ).pipe(
                Effect.flatMap(Schema.decodeUnknownEffect(Count)),
                Effect.map((rows) => rows[0]?.n ?? 0)
            );

        return {
            all: sql`SELECT body FROM lesson ORDER BY at, id`.pipe(
                Effect.flatMap(Schema.decodeUnknownEffect(Bodies)),
                Effect.flatMap(
                    Effect.forEach((row) =>
                        Schema.decodeEffect(LessonJson)(row.body)
                    )
                ),
                Effect.orDie
            ),
            // The checks and the write are one transaction, so two saves cannot both take the last place.
            save: (lesson) =>
                Effect.gen(function* () {
                    if ((yield* count({ id: lesson.id })) > 0)
                        return "known" as const;

                    if ((yield* count("all")) >= LESSONS_KEPT)
                        return "full" as const;

                    const body = yield* Schema.encodeEffect(LessonJson)(lesson);

                    yield* sql`INSERT INTO lesson (id, at, body) VALUES (${lesson.id}, ${lesson.at}, ${body})`;

                    return "saved" as const;
                }).pipe(sql.withTransaction, Effect.orDie),
            remove: (id) =>
                Effect.gen(function* () {
                    const there = (yield* count({ id })) > 0;

                    yield* sql`DELETE FROM lesson WHERE id = ${id}`;

                    return there;
                }).pipe(sql.withTransaction, Effect.orDie),
        };
    })
);
