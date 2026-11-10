// The Source instances of the config: each entry loaded with its kind.
import { Context, Effect, Layer } from "effect";
import { HaumeaConfig } from "../../app/config.ts";
import { KINDS } from "../catalog.ts";
import { SourceError, type LoadedSource, type SourceKind } from "../kind.ts";

/** A loaded instance, and whether the config enables it. */
export interface RunningSource extends LoadedSource {
    readonly enabled: boolean;
}

/** The kinds that plugins add to the catalog. None by default. */
export const PluginKinds = Context.Reference<ReadonlyArray<SourceKind>>(
    "haumea/PluginKinds",
    { defaultValue: () => [] }
);

/** The Source instances of the config, in config order. */
export class Sources extends Context.Service<
    Sources,
    { readonly instances: ReadonlyArray<RunningSource> }
>()("haumea/Sources") {
    /** Load each configured instance with its kind. An unknown kind, or settings that do not decode, stop the start. */
    static readonly layer = Layer.effect(
        Sources,
        Effect.gen(function* () {
            const config = yield* HaumeaConfig;

            return {
                instances: yield* loadInstances(config.sources, [
                    ...KINDS,
                    ...(yield* PluginKinds),
                ]),
            };
        })
    );
}

/** Load the instances of a `sources` config with a catalog of kinds. */
export const loadInstances = (
    sources: typeof HaumeaConfig.Service.sources,
    kinds: ReadonlyArray<SourceKind>
) =>
    Effect.forEach(Object.entries(sources), ([id, entry]) =>
        Effect.gen(function* () {
            const kind = kinds.find(
                (candidate) => candidate.kind === entry.kind
            );

            if (kind === undefined) {
                return yield* new SourceError({
                    source: id,
                    message: `Source ${id} has the unknown kind "${entry.kind}". Known kinds: ${kinds.map((item) => item.kind).join(", ")}.`,
                });
            }

            const loaded = yield* kind.load(id, entry.settings ?? {});

            return { ...loaded, enabled: entry.enabled ?? true };
        })
    );
