// What `haumea serve` says when it cannot start for a reason a person can repair: a config mistake, a port that
// is taken, a home that another haumea serves, a state that cannot be written, a plugin that does not load. One
// message that says what happened and what to do, with no stack. Any other failure is a fault of haumea.
import { dirname } from "node:path";
import { Cause, Option, Schema } from "effect";

/** What the message needs to know of the setup that did not start. */
export interface Setup {
    /** The config file. */
    readonly file: string;
    /** The port of the Sources (`http.port`). */
    readonly port: number;
    /** The address of the Sources' port (`http.host`), when the config names one. */
    readonly host?: string | undefined;
    /** The port of the dashboard (`http.adminPort`). */
    readonly adminPort: number;
    /** The state file (`state.path`). */
    readonly state: string;
}

/** The failures whose own message is already written for a person. */
const PLAIN = [
    "ConfigFileError",
    "StateLocked",
    "PluginError",
    "ModelEndpointError",
    // A Source that does not load: its kind's own sentence, such as two Sources on one route.
    "SourceError",
];

/** What a failed start leaves to read: the tag and message of a failure, or the code and path of the system. */
const Failure = Schema.Struct({
    _tag: Schema.optionalKey(Schema.String),
    message: Schema.optionalKey(Schema.String),
    code: Schema.optionalKey(Schema.String),
    path: Schema.optionalKey(Schema.String),
    port: Schema.optionalKey(Schema.Number),
    cause: Schema.optionalKey(
        Schema.Struct({
            code: Schema.optionalKey(Schema.String),
            port: Schema.optionalKey(Schema.Number),
        })
    ),
});

type Failure = typeof Failure.Type;

/**
 * A port that cannot be opened: the port, and the config key that sets it. It is found by the check before the
 * first write to the state (`PortClosed`), or by a listener that lost the port after that check (`ServeError`).
 */
const listener = (failure: Failure, setup: Setup): string | undefined => {
    const closed = failure._tag === "PortClosed" ? failure : failure.cause;
    const port = closed?.port;
    const code = closed?.code;

    if (
        (failure._tag !== "ServeError" && failure._tag !== "PortClosed") ||
        port === undefined ||
        (code !== "EADDRINUSE" && code !== "EACCES" && code !== "EADDRNOTAVAIL")
    )
        return undefined;

    // Only the Sources' port has an address a person sets.
    if (code === "EADDRNOTAVAIL")
        return `haumea cannot listen on the address ${setup.host ?? ""}: this machine has no such address. Set \`http.host\` in ${setup.file} to an address of this machine, such as 127.0.0.1, or remove it to listen on every address. haumea did not start.`;

    const key = port === setup.adminPort ? "http.adminPort" : "http.port";

    const use =
        port === setup.adminPort ? "the dashboard" : "the Sources and /health";

    return code === "EADDRINUSE"
        ? `Port ${port} (${use}) is in use: another program listens on it. Stop that program, or set another port as \`${key}\` in ${setup.file}. haumea did not start.`
        : `Port ${port} (${use}) cannot be opened by this user. Set a port above 1023 as \`${key}\` in ${setup.file}. haumea did not start.`;
};

/** A state that cannot be written: by the file system's word, or by the database's. */
const state = (
    { code = "", path, message = "" }: Failure,
    setup: Setup
): string | undefined => {
    const directory = dirname(setup.state);

    const refused =
        ["EACCES", "EPERM", "EROFS"].includes(code) &&
        path !== undefined &&
        path.startsWith(directory);

    const closed =
        message.includes("readonly database") ||
        message.includes("unable to open database file");

    return refused || closed
        ? `haumea cannot write its state in ${directory}: this user may not write ${path ?? setup.state}. Give yourself write access to it, or name another place as \`state.path\` in ${setup.file}. haumea did not start.`
        : undefined;
};

/** The message for a failed start that a person can repair. Nothing when the failure is not one of those. */
export const startFailure = (
    cause: Cause.Cause<unknown>,
    setup: Setup
): string | undefined => {
    const read = Schema.decodeUnknownOption(Failure)(Cause.squash(cause));

    if (Option.isNone(read)) return undefined;

    const failure = read.value;

    if (PLAIN.includes(failure._tag ?? "") && failure.message !== undefined)
        return `${failure.message}\nhaumea did not start.`;

    return listener(failure, setup) ?? state(failure, setup);
};
