// Owns snapshot reuse and collection of old trees left by earlier processes.
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { loadTrustedNative } from "../support/plugin/trust-native.ts";
import { snapshotPlugin } from "../../src/plugins/trust/snapshot.ts";
import { trustSetup } from "../support/plugin/trust.ts";

const capture = (at: ReturnType<typeof trustSetup>, version: string) => {
    writeFileSync(
        at.file,
        `import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(at.marker)}, import.meta.url); export default h => h.plugin({name:${JSON.stringify(version)}});`
    );
    at.trust();
    loadTrustedNative(at.config);

    return fileURLToPath(readFileSync(at.marker, "utf8"));
};

it("reuses the same verified tree across successful loads", () => {
    const at = trustSetup("required");
    const first = capture(at, "same");
    loadTrustedNative(at.config);
    expect(fileURLToPath(readFileSync(at.marker, "utf8"))).toBe(first);
    loadTrustedNative(at.config);
    expect(fileURLToPath(readFileSync(at.marker, "utf8"))).toBe(first);
});

it("removes only unreferenced trees older than a day on the next load", () => {
    const at = trustSetup("required");
    const stale = capture(at, "stale");
    const recent = capture(at, "recent");
    const current = capture(at, "current");
    const old = new Date(Date.now() - 86_400_001);
    utimesSync(dirname(stale), old, old);
    utimesSync(dirname(current), old, old);
    loadTrustedNative(at.config);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(recent)).toBe(true);
    expect(existsSync(current)).toBe(true);
});

it("keeps another live process's leased tree during cleanup", () => {
    const at = trustSetup("required");
    at.trust();

    const snapshot = snapshotPlugin(at.config, {
        file: at.file,
        origin: at.file,
        name: "reviewed",
        disabled: false,
    });

    snapshot.release();
    const old = new Date(Date.now() - 86_400_001);
    utimesSync(dirname(snapshot.file), old, old);
    capture(at, "replacement");
    expect(existsSync(snapshot.file)).toBe(true);
});

it("reaps dead process leases while collecting their abandoned trees", () => {
    const at = trustSetup("required");
    const stale = capture(at, "stale");
    capture(at, "current");
    const old = new Date(Date.now() - 86_400_001);
    utimesSync(dirname(stale), old, old);

    const marker = join(
        dirname(dirname(stale)),
        `.in-use-2147483647-${basename(dirname(stale))}`
    );

    writeFileSync(marker, "");
    loadTrustedNative(at.config);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(marker)).toBe(false);
});
