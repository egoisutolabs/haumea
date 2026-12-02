// The computer this command runs on, for `haumea service` and `haumea dev`: who the person is, the entry of this
// installation, how this process was started, and how to run a program of the system.
import { execFile } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { Predicate } from "effect";
import type { System } from "./service.ts";

/** The `haumea` entry of this package: the file a service starts. */
const ENTRY = fileURLToPath(new URL("../../bin/haumea.mjs", import.meta.url));

/**
 * The command line that started a process, without the words of its command: Node, the options of Node itself
 * (such as a loader) and the entry. The entry of the package (`bin/haumea.mjs`) runs the built code when there is
 * a build, so a process that came from another entry, such as the sources of a checkout, must not start it for
 * its children: they would run older code than their parent.
 */
export const startedBy = (
    node: Pick<NodeJS.Process, "execPath" | "execArgv" | "argv">
): ReadonlyArray<string> => [
    node.execPath,
    ...node.execArgv,
    node.argv[1] ?? ENTRY,
];

export const thisComputer = (): System => ({
    platform: process.platform,
    userHome: homedir(),
    uid: userInfo().uid,
    command: [process.execPath, ENTRY],
    self: startedBy(process),
    run: (file, args) =>
        new Promise((resolve) => {
            execFile(file, [...args], (error, stdout, stderr) => {
                // No such program has a text code (ENOENT); a program that failed has its exit code.
                const failed = Predicate.isNumber(error?.code) ? error.code : 1;

                resolve({
                    code: error === null ? 0 : failed,
                    text: `${stdout}${stderr}`,
                });
            });
        }),
});
