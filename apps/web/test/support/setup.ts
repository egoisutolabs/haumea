// Owns the patience of the dashboard's tests: the whole workspace runs its suites at once, and a page that
// waits for a read needs more than a second on a busy machine.
import { configure } from "@testing-library/react";

configure({ asyncUtilTimeout: 10_000 });
