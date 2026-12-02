// Validate generated editor documents with Draft 2020-12, including oneOf and not.
// Ajv is a development dependency of this package: only this test helper reads it.
import { Ajv2020 } from "ajv/dist/2020.js";
import type { JsonSchema } from "effect";

/** Compile the whole editor document, keeping references and branch rules intact. */
export const editorValidator = (document: JsonSchema.JsonSchema) =>
    new Ajv2020({ strict: false, validateFormats: false }).compile(document);
