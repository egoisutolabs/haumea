// Owns the place of a syntax error in a plugin file. Node's import gives the cause without the line for JavaScript,
// so the file is parsed one more time with `node --check`, which prints the line and a caret under the column.
import { spawnSync } from "node:child_process";

/** A place in a file, both counted from 1. */
export interface SyntaxPlace {
    readonly line: number;
    readonly column: number;
}

/**
 * Read the place from Node's report of a syntax error: a first line `<file>:<line>`, then the source line with a
 * line of carets under the fault. Nothing when the text is not such a report.
 */
export const placeIn = (report: string): SyntaxPlace | undefined => {
    const line = /^.*:(\d+)\r?\n/.exec(report)?.[1];
    const caret = /^(\s*)\^+\s*$/m.exec(report)?.[1];

    return line === undefined || caret === undefined
        ? undefined
        : { line: Number(line), column: caret.length + 1 };
};

const checked = (file: string): string => {
    const result = spawnSync(process.execPath, ["--check", file], {
        encoding: "utf8",
        timeout: 10_000,
    });

    return result.stderr ?? "";
};

/**
 * What to tell the author about a syntax error that the import of `file` threw. Node puts the place in the stack
 * of a TypeScript file; for JavaScript the file is parsed again to find it.
 */
export const syntaxFault = (file: string, error: SyntaxError): string => {
    const place = placeIn(error.stack ?? "") ?? placeIn(checked(file));

    return place === undefined
        ? `it has a syntax error: ${error.message}`
        : `it has a syntax error at line ${place.line}, column ${place.column}: ${error.message}`;
};
