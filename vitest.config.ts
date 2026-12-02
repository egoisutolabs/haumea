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
        // Tests that drive the command or a worker thread load the runtime: slow when every package runs at once.
        testTimeout: 30_000,
        // Each package's own setup, for its files only (`tools/workspace-test-setup.ts`).
        setupFiles: ["./tools/workspace-test-setup.ts"],
        include: [
            "{apps,packages,sources}/*/test/**/*.test.{ts,tsx}",
            "examples/**/*.test.ts",
        ],
        coverage: {
            provider: "v8",
            // Of the dashboard, the logic files (`apps/web/src/lib`): its components have no tests yet.
            include: [
                "{apps/cli,packages/*,sources/*}/src/**/*.ts",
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
                "sources/datadog/src/**": TARGET,
                "sources/github/src/**": TARGET,
                "sources/teams/src/**": TARGET,
                "sources/webhook/src/**": TARGET,
            },
        },
    },
});
