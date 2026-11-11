// The computer this command runs on, for `haumea service`: who the person is, how the command was started, and
// how to run a program of the system.
import { execFile } from "node:child_process";
import { homedir, userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { Predicate } from "effect";
import type { System } from "./service.ts";

/** The `haumea` entry of this package: the file a service starts. */
const ENTRY = fileURLToPath(new URL("../../bin/haumea.mjs", import.meta.url));

export const thisComputer = (): System => ({
    platform: process.platform,
    userHome: homedir(),
    uid: userInfo().uid,
    command: [process.execPath, ENTRY],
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
