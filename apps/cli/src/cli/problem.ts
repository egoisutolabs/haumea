// A problem of a command that the person can fix.

/**
 * A problem a person can fix. The command prints the message and exits with `code`: 1, or the code of the program
 * that the command ran for the person, so that a script sees the same code as from that program.
 */
export class Problem extends Error {
    readonly code: number;

    constructor(
        message: string,
        options: { readonly cause?: unknown; readonly code?: number } = {}
    ) {
        super(message, { cause: options.cause });
        this.code = options.code ?? 1;
    }
}
