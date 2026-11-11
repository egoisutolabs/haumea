// The test runner's settings for the whole workspace: `pnpm coverage` and `pnpm test:sqlite` run every package's
// tests in one process, and coverage is held to the target for all production code and for each package.
// `turbo run test` runs each package alone.
// `apps/cli/src/dev/` is the terminal harness of `haumea ask`: a tool for a developer, not part of the service.
// `apps/cli/src/serve.ts` runs in `apps/cli/test/start.test.ts` as a child process, which coverage cannot see.
import { defineConfig } from "vitest/config";
import { alias } from "./tools/workspace-alias.ts";

const TARGET = { statements: 80, branches: 80 };

export default defineConfig({
    resolve: { alias },
    test: {
        include: ["{apps,packages,plugins}/*/test/**/*.test.{ts,tsx}"],
        coverage: {
            provider: "v8",
            // Of the dashboard, the logic files (`apps/web/src/lib`): its components have no tests yet.
            include: [
                "{apps/cli,packages/*,plugins/*}/src/**/*.ts",
                "apps/web/src/lib/policy.ts",
                "apps/web/src/lib/policy-draft.ts",
            ],
            exclude: ["**/*.d.ts", "apps/cli/src/dev/**"],
            reporter: ["text-summary", "json-summary"],
            reportsDirectory: "coverage",
            // The target of AGENTS.md, for all the code and for each package alone: a well-tested package
            // does not hide one that is not. `pnpm coverage` fails below it.
            thresholds: {
                ...TARGET,
                "apps/cli/src/**": TARGET,
                "apps/web/src/lib/**": TARGET,
                "packages/core/src/**": TARGET,
                "plugins/datadog/src/**": TARGET,
                "plugins/github/src/**": TARGET,
                "plugins/teams/src/**": TARGET,
                "plugins/webhook/src/**": TARGET,
            },
        },
    },
});
