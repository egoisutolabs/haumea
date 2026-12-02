// The lock of a state file: one haumea serves one state. SQLite's transactions keep two writers apart, but each
// haumea also claims effects, timers and Evals in its own memory, so two on one state would each run the same work
// (dsh takes an exclusive lock on its state directory before it opens the database).
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Data, Effect } from "effect";

/** Another haumea serves this state. */
export class StateLocked extends Data.TaggedError("StateLocked")<{
    readonly message: string;
}> {}

/** The lock file of a state file. It holds the process id of the haumea that serves the state. */
export const lockFile = (statePath: string): string => `${statePath}.lock`;

/** Whether a process with this id runs. A process of another user counts as running. */
const runs = (pid: number): boolean => {
    try {
        process.kill(pid, 0);

        return true;
    } catch (error) {
        return error instanceof Error && "code" in error
            ? error.code === "EPERM"
            : false;
    }
};

const write = (file: string, flag: "wx" | "w") =>
    writeFileSync(file, `${process.pid}\n`, { flag, mode: 0o600 });

/** The id of another haumea that holds the lock and still runs. Nothing when the state is free. */
export const lockHolder = (statePath: string): number | undefined => {
    try {
        const holder = Number(readFileSync(lockFile(statePath), "utf8").trim());

        return Number.isInteger(holder) &&
            holder !== process.pid &&
            runs(holder)
            ? holder
            : undefined;
    } catch {
        return undefined;
    }
};

/** What a person reads when another haumea holds the lock: who, which file, and the ways out. */
export const lockedText = (statePath: string, holder: number): string =>
    `Another haumea (process ${holder}) serves this home: it holds the lock ${lockFile(statePath)}. One haumea serves one home. Stop that one first (Ctrl-C in its terminal, or \`haumea service uninstall\` when \`haumea service status\` shows it), or give this one another home directory with HAUMEA_HOME.`;

/** Take the lock, or answer the id of the haumea that holds it. A lock of a process that is gone is taken over. */
const take = (statePath: string): number | undefined => {
    const file = lockFile(statePath);

    mkdirSync(dirname(file), { recursive: true });

    try {
        write(file, "wx");

        return undefined;
    } catch {
        const holder = lockHolder(statePath);

        if (holder !== undefined) return holder;

        // The holder ended without its release (a kill, a power cut): the state is free.
        write(file, "w");

        return undefined;
    }
};

/**
 * Hold the lock of a state file for the life of the scope. Fails when another haumea that still runs holds it.
 * A state in memory has no lock.
 */
export const stateLock = (statePath: string) =>
    statePath === ":memory:"
        ? Effect.void
        : Effect.acquireRelease(
              Effect.suspend(() => {
                  const holder = take(statePath);

                  return holder === undefined
                      ? Effect.void
                      : Effect.fail(
                            new StateLocked({
                                message: lockedText(statePath, holder),
                            })
                        );
              }),
              () =>
                  Effect.sync(() =>
                      rmSync(lockFile(statePath), { force: true })
                  )
          );
