// Resolve the public testing entry to source when running these examples alone.
import { defineConfig } from "vitest/config";
import { alias } from "../tools/workspace-alias.ts";

export default defineConfig({
    resolve: { alias },
    // Some examples drive the `haumea` command, which loads the runtime: slow under the parallel runs of
    // `pnpm check`.
    test: { testTimeout: 30_000 },
});
