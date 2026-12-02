// Owns the one rule of a part's functions: each returns an Effect. The type gives the compiler a sentence that
// says what to write for a function that answers a plain value or a promise; the check finds, when a plugin
// loads, the shapes that can be known without calling the function.
import type { Effect } from "effect";
import { WRITE_AN_EFFECT } from "../work.ts";
import type { Erased } from "./host.ts";

/**
 * Nothing more for a function that returns the Effect it must. For any other one, a field that cannot be given:
 * the compiler then names the sentence below and what the function returns. A plain value or a promise gets the
 * sentence that says what to write; an Effect of another type gets the one that says it does not fit.
 */
export type ReturnsEffect<Field extends string, Made, Right> = [Made] extends [
    Right,
]
    ? unknown
    : [Made] extends [Effect.Effect<Erased, Erased, Erased>]
      ? {
            readonly [
                K in `\`${Field}\` returns an Effect that does not fit: what it succeeds with, or what it fails with, is not what this part takes. It returns`
            ]: Made;
        }
      : {
            readonly [
                K in `\`${Field}\` must return an Effect. Write Effect.succeed(value) for a value, Effect.promise(() => promise) or Effect.tryPromise(() => promise) for a promise. It returns`
            ]: Made;
        };

/**
 * The declared part when a check found nothing, and else the check's own sentence in its place: a value that no
 * list of parts takes, so the compiler names the sentence where the part is used. A constructor whose function
 * takes arguments of an inferred type (a tool's decoded arguments, a Source's settings) checks on its answer and
 * not on its argument: a check on the argument would stop the compiler from reading what the function returns.
 */
export type Fitting<Check, Then> = unknown extends Check ? Then : Check;

/** What an Effect succeeds with, fails with and requires. A value that is no Effect has none of them. */
export type SuccessOf<T> =
    T extends Effect.Effect<infer A, infer _E, infer _R> ? A : never;

export type FailureOf<T> =
    T extends Effect.Effect<infer _A, infer E, infer _R> ? E : never;

export type NeedsOf<T> =
    T extends Effect.Effect<infer _A, infer _E, infer R> ? R : never;

/** Give this in place of the sentence about a removed parameter, for a function that a part must have. */
export const REQUIRED = "required";

const isAsync = <F>(given: F): boolean =>
    Object.prototype.toString.call(given) === "[object AsyncFunction]";

/**
 * Why a function of a part cannot be used as it is written, or nothing. A value that is no function is no part.
 * An `async` function answers a promise, and a function with more parameters than the contract gives was written
 * for the plain form that haumea had until 2026-12-01: all three are known before the function is called. `place` names the function as its author wrote
 * it; `most` is the number of arguments it gets, and `gone` says where the removed argument's facts are now.
 */
export const functionFault = <F>(
    place: string,
    given: F,
    most: number,
    gone?: string
): string | undefined => {
    if (given === undefined)
        return gone === REQUIRED
            ? `${place} is missing: it is a function that returns an Effect.`
            : undefined;

    // A plugin is often JavaScript: a field may hold what no type allows.
    if (typeof given !== "function")
        return `${place} must be a function that returns an Effect.`;

    if (isAsync(given))
        return `${place} is an \`async\` function, which answers a promise. Every function of a plugin returns an Effect: write it without \`async\`. ${WRITE_AN_EFFECT}`;

    return given.length > most && gone !== undefined && gone !== REQUIRED
        ? `${place} takes ${given.length} parameters and gets ${most}. ${gone}`
        : undefined;
};
