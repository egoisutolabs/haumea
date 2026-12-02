// The two ports of a haumea that serves, and the check that this process can open them. `haumea doctor` reports
// it; `haumea serve` makes it before its first write to the state, so that a start on a taken port changes nothing.
import { createServer } from "node:net";
import { HaumeaConfig } from "@haumea/core/app/config.ts";
import type { HaumeaConfigValue } from "@haumea/core/app/config/schema.ts";
import { Data, Effect, Layer } from "effect";

/** One port of the config: its key, the address `haumea serve` binds (none: every address), and what it serves. */
export interface ServingPort {
    readonly key: "http.port" | "http.adminPort";
    readonly port: number;
    readonly host: string | undefined;
    readonly use: string;
}

/** The port of the Sources and the port of the dashboard. Port 0 is no fixed port, and is left out. */
export const servingPorts = (
    config: HaumeaConfigValue
): ReadonlyArray<ServingPort> =>
    [
        {
            key: "http.port" as const,
            port: config.http?.port ?? 3978,
            host: config.http?.host,
            use: "the Sources and /health",
        },
        {
            key: "http.adminPort" as const,
            port: config.http?.adminPort ?? 3979,
            host: "127.0.0.1",
            use: "the dashboard",
        },
    ].filter((entry) => entry.port !== 0);

/** The addresses that mean every address of the machine: no host at all, and the two "any" addresses. */
export const everyAddress = (host: string | undefined): boolean =>
    host === undefined || host === "0.0.0.0" || host === "::";

/**
 * Where a listener takes requests, as a person reads it: `on every address of this machine, port 3978`, or
 * `on 127.0.0.1:3978`. An IPv6 address is written in brackets, as in a URL.
 */
export const listensOn = (host: string | undefined, port: number): string =>
    host === undefined || everyAddress(host)
        ? `on every address of this machine, port ${port}`
        : `on ${host.includes(":") ? `[${host}]` : host}:${port}`;

/** Open and close a port at one address. Answers the system's code when it cannot be opened. */
const probed = (
    port: number,
    host: string | undefined
): Promise<string | undefined> =>
    new Promise((resolve) => {
        const probe = createServer();

        probe.once("error", (error) =>
            resolve("code" in error ? String(error.code) : "unknown")
        );
        probe.listen({ port, host }, () =>
            probe.close(() => resolve(undefined))
        );
    });

/**
 * Why this process cannot open the port now, as the system's code (`EADDRINUSE`, `EACCES`), or nothing when it
 * can. The port is opened and closed at once: nothing is served on it. A port for every address is also taken
 * when another program listens on it at the loopback address alone: the system lets both listen, and every
 * request from this computer would then reach the other program.
 */
export const closedBy = async (
    port: number,
    host: string | undefined
): Promise<string | undefined> => {
    const code = await probed(port, host);

    if (code !== undefined || !everyAddress(host)) return code;

    return (await probed(port, "127.0.0.1")) === "EADDRINUSE"
        ? "EADDRINUSE"
        : undefined;
};

/** A port of the config that this process cannot open. */
export class PortClosed extends Data.TaggedError("PortClosed")<{
    readonly port: number;
    /** The address of the listener, when the config names one (`http.host`). */
    readonly host?: string;
    /** The system's code: `EADDRINUSE` for a port another program has, `EADDRNOTAVAIL` for an address the machine lacks. */
    readonly code: string;
}> {}

/**
 * Stop the start when a port of the config cannot be opened. It opens no port for serving: the listeners still
 * open after the Engine is built, so that no request waits on a port without routes.
 */
export const OpenablePorts = Layer.effectDiscard(
    Effect.gen(function* () {
        for (const { port, host } of servingPorts(yield* HaumeaConfig)) {
            const code = yield* Effect.promise(() => closedBy(port, host));

            if (code !== undefined)
                return yield* host === undefined
                    ? new PortClosed({ port, code })
                    : new PortClosed({ port, code, host });
        }
    })
);
