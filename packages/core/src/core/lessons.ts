// Lessons: what haumea keeps from one Ticket for the Tickets after it, such as "the staging job of checkout is
// `checkout-stg-deploy`". A Lesson is a claim with its origin, never an instruction: it gives no authority, and the
// tool guard checks every call as before. Only work that a person asked for can save one, under a tool rule of the
// Policy (`lesson:<source>`); a person removes one in the dashboard.
import { Context, Effect, Layer, Ref, Schema } from "effect";

/** The most characters of one Lesson: a fact, not a document. */
export const LESSON_CHARS = 400;

/** How many Lessons the state keeps. A full book takes no new one until one is removed. */
export const LESSONS_KEPT = 60;

export const Lesson = Schema.Struct({
    id: Schema.String,
    /** One line. */
    text: Schema.String,
    /** The Source of the Ticket that saved it. */
    source: Schema.String,
    ticketId: Schema.String,
    /** The person who asked for that Ticket's work, as their Source names them. */
    by: Schema.String,
    /** Epoch milliseconds. */
    at: Schema.Number,
});

export type Lesson = typeof Lesson.Type;

/** The tool name a Lesson is saved or removed under, for the Policy's tool rules: `lesson:<source>`. */
export const lessonToolName = (source: string): string => `lesson:${source}`;

/** A Lesson's text as it is kept: one line, no longer than `LESSON_CHARS`. */
export const lessonLine = (text: string): string =>
    text.replace(/\s+/g, " ").trim().slice(0, LESSON_CHARS);

export class Lessons extends Context.Service<
    Lessons,
    {
        /** Every Lesson, oldest first. */
        readonly all: Effect.Effect<ReadonlyArray<Lesson>>;
        /** Keep a Lesson. `known`: one with this id is there (a call that ran again). `full`: no room. */
        readonly save: (
            lesson: Lesson
        ) => Effect.Effect<"saved" | "known" | "full">;
        /** Remove a Lesson. Answers whether it was there. */
        readonly remove: (id: string) => Effect.Effect<boolean>;
    }
>()("haumea/Lessons") {}

/** The Lessons in memory, for tests and local runs. */
export const MemoryLessons = Layer.effect(
    Lessons,
    Effect.gen(function* () {
        const kept = yield* Ref.make<ReadonlyArray<Lesson>>([]);

        return {
            all: Effect.map(Ref.get(kept), (all) =>
                all.toSorted(
                    (left, right) =>
                        left.at - right.at || left.id.localeCompare(right.id)
                )
            ),
            save: (lesson) =>
                Ref.modify(kept, (all) => {
                    if (all.some((one) => one.id === lesson.id))
                        return ["known", all];

                    return all.length >= LESSONS_KEPT
                        ? ["full", all]
                        : ["saved", [...all, lesson]];
                }),
            remove: (id) =>
                Ref.modify(kept, (all) => [
                    all.some((one) => one.id === id),
                    all.filter((one) => one.id !== id),
                ]),
        };
    })
);

const day = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** The Lessons as an agent reads them: each with its id, its day and where it came from. */
export const lessonsText = (lessons: ReadonlyArray<Lesson>): string =>
    lessons
        .map(
            (lesson) =>
                `- [${lesson.id}, ${day(lesson.at)}, Ticket ${lesson.ticketId}] ${lessonLine(lesson.text)}`
        )
        .join("\n");
