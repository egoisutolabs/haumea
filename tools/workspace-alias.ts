// The packages of the workspace, for the test runner: an import of `@haumea/<package>` reads the package's source
// file itself, not the link in `node_modules`. So a module is loaded one time, however it is imported, and coverage
// counts the code that a test of another package runs.
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

export const alias = [
    // The dashboard's own imports (`@/lib/...`), for its tests.
    { find: /^@\/(.+)$/, replacement: `${root}apps/web/src/$1` },
    {
        find: /^@haumea\/core\/plugin$/,
        replacement: `${root}packages/core/src/plugin.ts`,
    },
    {
        find: /^@haumea\/core\/(.+)$/,
        replacement: `${root}packages/core/src/$1`,
    },
    {
        find: /^@haumea\/(teams|github|datadog|webhook)$/,
        replacement: `${root}plugins/$1/src/index.ts`,
    },
    {
        find: /^@haumea\/(teams|github|datadog|webhook)\/(.+)$/,
        replacement: `${root}plugins/$1/src/$2`,
    },
];
