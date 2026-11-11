// The Source instances of the config: each entry loaded with its kind.
import { Context, Effect, Layer, Predicate } from "effect";
import { HaumeaConfig } from "../../app/config.ts";
import { KINDS } from "../catalog.ts";
import {
    routePath,
    SourceError,
    type LoadedSource,
    type SourceKind,
} from "../kind.ts";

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

type SourcesConfig = typeof HaumeaConfig.Service.sources;

/**
 * Two enabled instances that receive on one route path, or nothing. Every kind takes its path from the setting
 * `path`, with `/sources/<id>` as the default. The router keeps one handler of a path, so the other instance would
 * get no event, without a word.
 */
const sharedRoute = (
    sources: SourcesConfig,
    loaded: ReadonlyArray<RunningSource>
): SourceError | undefined => {
    const taken = new Map<string, string>();

    for (const instance of loaded) {
        if (!instance.enabled || instance.routes === undefined) continue;

        const given = sources[instance.id]?.settings?.["path"];

        const path = routePath(
            Predicate.isString(given) ? given : `/sources/${instance.id}`
        );

        const other = taken.get(path);

        if (other !== undefined)
            return new SourceError({
                source: instance.id,
                message: `The Sources ${other} and ${instance.id} both receive on the path ${path}. Give one of them another \`path\`.`,
            });

        taken.set(path, instance.id);
    }

    return undefined;
};

/** Load the instances of a `sources` config with a catalog of kinds. Two that share a route path stop the start. */
export const loadInstances = (
    sources: SourcesConfig,
    kinds: ReadonlyArray<SourceKind>
) =>
    Effect.gen(function* () {
        const loaded = yield* loadEach(sources, kinds);
        const shared = sharedRoute(sources, loaded);

        return shared === undefined ? loaded : yield* shared;
    });

const loadEach = (sources: SourcesConfig, kinds: ReadonlyArray<SourceKind>) =>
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
