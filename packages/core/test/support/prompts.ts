// The prompt files of the package, by name, wherever the tests are started from.
import { join } from "node:path";
import { PACKAGE_ROOT } from "../../src/app/home.ts";

export const prompt = (file: string): string =>
    join(PACKAGE_ROOT, "prompts", file);
