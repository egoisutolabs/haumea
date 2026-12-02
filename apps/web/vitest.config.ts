// The tests of this package alone (`turbo run test`). The workspace's packages resolve to their sources.
import { defineConfig } from "vitest/config";
import { alias } from "../../tools/workspace-alias.ts";

export default defineConfig({
    resolve: { alias },
    test: { testTimeout: 30_000, setupFiles: ["./test/support/setup.ts"] },
});
