// The checks of `haumea doctor` that say whether `haumea serve` would start and work now: the state can be
// written, no other haumea serves this home, the two ports are free, and the model endpoint answers with this key.
import { accessSync, constants, existsSync } from "node:fs";
import { dirname } from "node:path";
import type { HaumeaConfigValue } from "@haumea/core/app/config/schema.ts";
import type { ModelEndpoints, RoleModel } from "@haumea/core/llm/endpoints.ts";
import type { Redactor } from "@haumea/core/plugins/redact.ts";
import { Receipts } from "@haumea/core/core/outbox.ts";
import {
    undeliveredOf,
    undeliveredText,
} from "@haumea/core/core/outbox/health.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";
import { lockFile, lockHolder } from "@haumea/core/store/state-lock.ts";
import { Effect } from "effect";
import { askModels } from "../../model-check.ts";
import {
    closedBy,
    everyAddress,
    listensOn,
    servingPorts,
} from "../../ports.ts";
import type { Checks } from "../doctor.ts";

/** The nearest directory that is there, from `path` up. */
const existing = (path: string): string =>
    existsSync(path) || dirname(path) === path ? path : existing(dirname(path));

const writable = (path: string): boolean => {
    try {
        accessSync(path, constants.W_OK);

        return true;
    } catch {
        return false;
    }
};

/**
 * Check that the state can be written, and whether another haumea serves it. Answers the process of that haumea:
 * the ports are its own then, and a second `haumea serve` on this home would not start.
 */
export const checkState = (
    statePath: string,
    { good, bad, note }: Checks
): number | undefined => {
    const directory = dirname(statePath);
    const present = existing(directory);

    if (!writable(present))
        bad(
            present === directory
                ? `the state directory ${directory} cannot be written by this user. Give yourself write access to it, or name another place in \`state.path\`.`
                : `the state directory ${directory} cannot be made: ${present} cannot be written by this user. Give yourself write access to it, or name another place in \`state.path\`.`
        );
    else if (existsSync(statePath) && !writable(statePath))
        bad(
            `the state file ${statePath} cannot be written by this user. Give yourself write access to it.`
        );
    else good(`the state directory ${directory} can be written`);

    const holder = lockHolder(statePath);

    if (holder === undefined) good("no other haumea serves this home");
    else
        note(
            `a haumea serves this home now (process ${holder}, lock ${lockFile(statePath)}): a second \`haumea serve\` here would not start. It reads a changed config at its next start.`
        );

    return holder;
};

/**
 * Say how many messages did not go out, with where a person acts on them: a reply that a Source refused, or that
 * keeps failing, is otherwise only in the log of `haumea serve` and on the dashboard. Read from the state file, so
 * it is also true while a haumea serves this home. Answers how many there are.
 */
export const checkOutbox = (
    statePath: string,
    { note }: Checks
): Effect.Effect<number> => {
    // A home that never started has no state, and opening one would make it.
    if (!existsSync(statePath)) return Effect.succeed(0);

    return Effect.gen(function* () {
        const found = undeliveredOf(yield* (yield* Receipts).stuck);
        const text = undeliveredText(found);

        if (text !== undefined) note(text);

        return found.parked + found.abandoned + found.retried;
    }).pipe(
        Effect.provide(sqliteAt(statePath)),
        // A state that cannot be read is told by the check of the state itself.
        Effect.catchCause(() => Effect.succeed(0))
    );
};

/**
 * Say where the Sources' port listens. Every address of the machine is a note: whoever reaches the machine
 * reaches the port, which is right behind a proxy or in a container, and not on a computer on an open network.
 */
export const checkListening = (
    config: HaumeaConfigValue,
    { note, fact = note }: Checks
): void => {
    const host = config.http?.host;
    const port = config.http?.port ?? 3978;

    if (everyAddress(host))
        note(
            `the Sources' port listens ${listensOn(host, port)}: every computer that reaches this one reaches it. Behind a proxy on this computer, set \`http.host\` to 127.0.0.1; in a container, leave it.`
        );
    else fact(`the Sources' port listens ${listensOn(host, port)}`);
};

/** Check that the port of the Sources and the port of the dashboard are free. */
export const checkPorts = async (
    config: HaumeaConfigValue,
    file: string,
    { good, bad }: Checks
): Promise<void> => {
    for (const { key, port, host, use } of servingPorts(config)) {
        const code = await closedBy(port, host);

        if (code === undefined) good(`port ${port} is free (${use})`);
        else if (code === "EADDRNOTAVAIL")
            bad(
                `haumea cannot listen on the address ${host ?? ""} (${use}): this machine has no such address. Set \`http.host\` in ${file} to an address of this machine, such as 127.0.0.1, or remove it to listen on every address.`
            );
        else
            bad(
                `port ${port} (${use}) is in use by another program. Stop that program, or set another port as \`${key}\` in ${file}.`
            );
    }
};

/**
 * Check the model of each role one time (`model-check.ts`). An endpoint that does not answer, or that refuses the
 * key, keeps haumea from work and does not stop its start, and so does a plugin's own model that fails on one
 * test message.
 */
export const checkModelEndpoints = async (
    endpoints: ModelEndpoints,
    answering: (model: RoleModel) => Redactor,
    { good, bad, note, unready = bad }: Checks
): Promise<void> => {
    for (const answer of await askModels(endpoints, answering)) {
        if (answer.problem !== undefined) {
            unready(answer.problem);
            continue;
        }

        good(`${answer.subject} answers`);

        if (answer.unlisted !== undefined) note(answer.unlisted);
    }
};
