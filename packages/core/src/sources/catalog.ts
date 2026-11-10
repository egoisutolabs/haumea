// The catalog: the Source kinds that haumea has itself. Every other kind comes from a plugin: the packages the
// `haumea` command brings (`@haumea/teams`, `@haumea/github`, ...) and the files of a person's setup.
import { ConsoleKind } from "./console.ts";
import type { SourceKind } from "./kind.ts";

/** The kinds of the runtime itself: the conversation of the operator's dashboard. */
export const KINDS: ReadonlyArray<SourceKind> = [ConsoleKind];
