// The test runner's settings for the whole workspace: `pnpm coverage` and `pnpm test:sqlite` run every package's
// tests in one process, so coverage counts all production code together. `turbo run test` runs each package alone.
// `apps/cli/src/dev/` is the terminal harness of `haumea ask`: a tool for a developer, not part of the service.
// `apps/cli/src/serve.ts` runs in `apps/cli/test/start.test.ts` as a child process, which coverage cannot see.
import { defineConfig } from "vitest/config";
import { alias } from "./tools/workspace-alias.ts";

export default defineConfig({
    resolve: { alias },
    test: {
        include: ["{apps,packages,plugins}/*/test/**/*.test.ts"],
        coverage: {
            provider: "v8",
            include: ["{apps/cli,packages/*,plugins/*}/src/**/*.ts"],
            exclude: ["**/*.d.ts", "apps/cli/src/dev/**"],
            reporter: ["text-summary", "json-summary"],
            reportsDirectory: "coverage",
            // The target of AGENTS.md. `pnpm coverage` fails below it.
            thresholds: { statements: 80, branches: 80 },
        },
    },
});
