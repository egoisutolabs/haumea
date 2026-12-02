// The tests of this package alone (`turbo run test`). The workspace's packages resolve to their sources.
import { defineConfig } from "vitest/config";
import { alias } from "../../tools/workspace-alias.ts";

export default defineConfig({
    resolve: { alias },
    // The trust tests load a plugin in a child process, which loads the runtime: slow under the parallel runs of
    // `pnpm check`.
    test: { testTimeout: 30_000 },
});
