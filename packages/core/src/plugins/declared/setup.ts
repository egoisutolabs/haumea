// Owns the call of a Source kind's `setup`, a plain function of a plugin: the starting config of a new instance.
// It runs in a fiber that holds nothing, and its answer is the host's own copy; the function `example` inside the
// answer is a function of the plugin too, so it is called the same way.
import { Predicate } from "effect";
import type { SourceKind, SourceSetup } from "../../sources/kind.ts";
import type { PluginHost } from "./host.ts";

/** A kind's `setup` as the host calls it. */
export const confinedSetup =
    (
        host: Pick<PluginHost, "sync">,
        setup: NonNullable<SourceKind["setup"]>
    ): NonNullable<SourceKind["setup"]> =>
    (prefix) => {
        const made: SourceSetup = host.sync(() => setup(prefix));

        // A plugin is often JavaScript: an answer that is no object is refused by the caller's own check.
        if (!Predicate.isObject(made)) return made;

        const { example } = made;

        return Predicate.isFunction(example)
            ? {
                  ...made,
                  example: (url, secret) =>
                      host.sync(() => example(url, secret)),
              }
            : made;
    };
