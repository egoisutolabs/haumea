// Owns the record of the parts that haumea's constructors made (`haumea.tool`, `haumea.hooks`, `haumea.command`,
// `haumea.model`, `haumea.source`). A constructor answers a frozen token with the part's tag and name; the
// function that binds the part to a plugin's host is kept here, by the token's identity. So an object that a
// plugin wrote with the tag of a part is no part, and a plugin cannot put another function in a part's place.
import { Predicate } from "effect";
import type { Erased } from "./apart.ts";
import type { PluginHost } from "./host.ts";

declare const Requirements: unique symbol;

/**
 * A declared part: `R` is what its Effects still need, `Name` the name a message of the compiler gives it, and
 * `Bound` the part as the host holds it.
 */
export interface DeclaredPart<
    Tag extends string,
    Bound,
    out R,
    out Name extends string = string,
> {
    readonly [Requirements]?: (_: never) => R;
    readonly _tag: Tag;
    readonly name: Name;
    readonly bound?: (_: never) => Bound;
}

interface Kept {
    readonly tag: string;
    /** The binder of the part: what it answers is the bound part of the kind that `tag` names. */
    readonly bind: (host: PluginHost) => Erased;
}

const kept = new WeakMap<object, Kept>();

/** The token of a part that a constructor made: its tag and name, frozen. `bind` is kept for the host alone. */
export const declared = <Tag extends string, Bound, Name extends string>(
    tag: Tag,
    name: Name,
    bind: (host: PluginHost) => Bound
): DeclaredPart<Tag, Bound, never, Name> => {
    const token = Object.freeze({ _tag: tag, name });

    kept.set(token, { tag, bind });

    return token;
};

/** Whether a constructor of haumea made this value as a part of this kind. An object with the tag alone is none. */
export const isDeclared = <Entry, Tag extends string>(
    part: Entry,
    tag: Tag
    // oxlint-disable-next-line typescript/no-explicit-any -- the requirement of a declared part is checked at its declaration
): part is Entry & DeclaredPart<Tag, any, any> =>
    Predicate.isObject(part) && kept.get(part)?.tag === tag;

/** The part bound to a host. Only `haumea.plugin` calls it, with the host it made. */
export const bindTo = <Bound>(
    // oxlint-disable-next-line typescript/no-explicit-any -- as above
    part: DeclaredPart<string, Bound, any>,
    host: PluginHost
): Bound => {
    const found = kept.get(part);

    if (found === undefined)
        throw new TypeError(
            "This part was not made by a constructor of haumea."
        );

    // The constructor that made the token kept the binder of this kind of part with it.
    const bound: Bound = found.bind(host);

    return bound;
};
