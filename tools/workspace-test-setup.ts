// The setup of a test file when the whole workspace runs in one process (`pnpm coverage`, `pnpm test:sqlite`): a
// package's own setup is used for its files, as `turbo run test` uses it. Only the dashboard has one.
import { expect } from "vitest";

if (expect.getState().testPath?.includes("/apps/web/") === true)
    await import("../apps/web/test/support/setup.ts");
