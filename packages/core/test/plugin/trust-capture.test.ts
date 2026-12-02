// Own the race between reading approved bytes and writing the import snapshot.
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { capturePlugin } from "../../src/plugins/trust.ts";
import { snapshotCaptured } from "../../src/plugins/trust/snapshot.ts";
import { trustSetup } from "../support/plugin/trust.ts";

it("writes captured approved bytes even if the source changes before snapshot creation", () => {
    const at = trustSetup("required");

    const entry = {
        origin: at.file,
        file: at.file,
        name: "reviewed",
        disabled: false,
    };

    at.trust();
    const captured = capturePlugin(at.config, entry, true);
    writeFileSync(at.file, "throw new Error('unreviewed');");
    const snapshot = snapshotCaptured(at.config, entry, captured);
    expect(readFileSync(snapshot, "utf8")).toBe(at.body);
    expect(readFileSync(at.file, "utf8")).toContain("unreviewed");
});
