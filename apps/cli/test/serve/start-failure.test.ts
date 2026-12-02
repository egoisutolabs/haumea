// What `haumea serve` says of a start that failed (`start-failure.ts`): one message for each failure a person
// can repair, with the config key to change, and nothing for a fault of haumea, which is shown as it is.
import { ConfigFileError } from "@haumea/core/app/config.ts";
import { Cause, type Schema } from "effect";
import { describe, expect, it } from "vitest";
import { startFailure } from "../../src/start-failure.ts";

const SETUP = {
    file: "/home/haumea.json",
    port: 3978,
    adminPort: 3979,
    state: "/home/state/haumea.db",
};

/** The message for a failure: one of haumea's, or what the system or the database left. */
const said = (failure: Schema.Json | Error): string | undefined =>
    startFailure(Cause.fail(failure), SETUP);

describe("the message of a start that failed", () => {
    it("is the failure's own sentence when that is written for a person", () => {
        expect(
            said(
                new ConfigFileError({
                    message: "/home/haumea.json has a mistake.",
                })
            )
        ).toBe("/home/haumea.json has a mistake.\nhaumea did not start.");
        expect(
            said({ _tag: "SourceError", message: "Two Sources on one route." })
        ).toBe("Two Sources on one route.\nhaumea did not start.");
    });

    it.each([
        [3978, "the Sources and /health", "http.port"],
        [3979, "the dashboard", "http.adminPort"],
    ])(
        "names the taken port %i, what it is for (%s) and its key `%s`",
        (port, use, key) => {
            expect(said({ _tag: "PortClosed", port, code: "EADDRINUSE" })).toBe(
                `Port ${port} (${use}) is in use: another program listens on it. Stop that program, or set another port as \`${key}\` in /home/haumea.json. haumea did not start.`
            );
        }
    );

    it("says the same of a port that a listener lost after the check", () => {
        expect(
            said({
                _tag: "ServeError",
                cause: { code: "EADDRINUSE", port: 3979 },
            })
        ).toContain("Port 3979 (the dashboard) is in use");
    });

    it("says to use a port above 1023 when this user may not open the port", () => {
        expect(said({ _tag: "PortClosed", port: 80, code: "EACCES" })).toBe(
            "Port 80 (the Sources and /health) cannot be opened by this user. Set a port above 1023 as `http.port` in /home/haumea.json. haumea did not start."
        );
    });

    it("names `http.host` when the machine has no such address", () => {
        expect(
            startFailure(
                Cause.fail({
                    _tag: "PortClosed",
                    port: 3978,
                    host: "192.0.2.1",
                    code: "EADDRNOTAVAIL",
                }),
                { ...SETUP, host: "192.0.2.1" }
            )
        ).toBe(
            "haumea cannot listen on the address 192.0.2.1: this machine has no such address. Set `http.host` in /home/haumea.json to an address of this machine, such as 127.0.0.1, or remove it to listen on every address. haumea did not start."
        );
    });

    it.each(["EACCES", "EPERM", "EROFS"])(
        "names the file it may not write when the file system refuses the state (%s)",
        (code) => {
            expect(said({ code, path: "/home/state/haumea.db.lock" })).toBe(
                "haumea cannot write its state in /home/state: this user may not write /home/state/haumea.db.lock. Give yourself write access to it, or name another place as `state.path` in /home/haumea.json. haumea did not start."
            );
        }
    );

    it.each([
        "attempt to write a readonly database",
        "unable to open database file",
    ])("names the state file when the database says `%s`", (message) => {
        expect(said({ message })).toContain(
            "haumea cannot write its state in /home/state: this user may not write /home/state/haumea.db."
        );
    });

    it.each([
        [
            "a refused file that is not the state",
            { code: "EACCES", path: "/etc/hosts" },
        ],
        ["a refused write with no path", { code: "EACCES" }],
        [
            "a listener that failed for another reason",
            { _tag: "ServeError", cause: { code: "ENOTSUP", port: 3978 } },
        ],
        [
            "a listener failure with no port",
            { _tag: "ServeError", cause: { code: "EADDRINUSE" } },
        ],
        [
            "a port failure of another part",
            { _tag: "Other", port: 3978, code: "EADDRINUSE" },
        ],
        ["a known failure with no sentence", { _tag: "PluginError" }],
        ["a value that is no failure", "boom"],
    ])("has no message for %s: that is a fault of haumea", (_name, failure) => {
        expect(said(failure)).toBeUndefined();
    });

    it("has no message for a defect", () => {
        expect(
            startFailure(Cause.die(new TypeError("x is not a function")), SETUP)
        ).toBeUndefined();
    });
});
