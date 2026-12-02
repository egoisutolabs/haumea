// The tests of this package alone (`turbo run test`). The workspace's packages resolve to their sources.
import { defineConfig } from "vitest/config";
import { alias } from "../../tools/workspace-alias.ts";

export default defineConfig({
    resolve: { alias },
    // `haumea plugin check` loads each plugin in a worker thread that loads the runtime: under the parallel runs of
    // `pnpm check` one such test takes more than the default five seconds.
    test: { testTimeout: 30_000 },
});
