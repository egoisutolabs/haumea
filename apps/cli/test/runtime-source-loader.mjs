// Resolve workspace packages to current source when testing Node compositions.
import { registerHooks } from "node:module";

registerHooks({
    resolve(specifier, context, next) {
        const core = /^@haumea\/core\/(.+)$/.exec(specifier)?.[1];

        const provider = /^@haumea\/(teams|github|datadog|webhook)$/.exec(
            specifier
        )?.[1];

        const path =
            core === undefined
                ? provider === undefined
                    ? undefined
                    : `../../../sources/${provider}/src/index.ts`
                : `../../../packages/core/src/${core.endsWith(".ts") ? core : `${core}.ts`}`;

        return next(
            path === undefined
                ? specifier
                : new URL(path, import.meta.url).href,
            context
        );
    },
});
