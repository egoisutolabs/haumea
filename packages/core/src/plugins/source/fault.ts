// Owns the sentence for a value of a plain-function Source that does not fit: a definition, or an answer of
// `receive`. It is the plugin contract's sentence (`../fault.ts`), in the words of a Source: its top level holds
// fields, not the parts of a plugin.
import type { Schema } from "effect";
import { schemaFault } from "../fault.ts";

/** Why `value` does not fit, in one sentence that names the field as the author wrote it. */
export const fieldFault = <V extends object>(
    error: Schema.SchemaError,
    value: V
): string =>
    schemaFault(error, value).replace(
        "is not a part of a plugin. The parts are:",
        "is not a field. The fields are:"
    );
