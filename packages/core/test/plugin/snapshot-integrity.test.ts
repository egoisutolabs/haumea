// Owns refusal of altered cache trees and reuse across equivalent lock ordering.
import { renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { capturePlugin } from "../../src/plugins/trust.ts";
import { snapshotCaptured } from "../../src/plugins/trust/snapshot.ts";
import { trustSetup } from "../support/plugin/trust.ts";

it.each(["changed", "added", "missing", "symlink"])(
    "refuses cached bytes that are %s",
    (change) => {
        const at = trustSetup("required");
        at.trust();

        const entry = {
            file: at.file,
            origin: at.file,
            name: "reviewed",
            disabled: false,
        };

        const captured = capturePlugin(at.config, entry, true);
        const file = snapshotCaptured(at.config, entry, captured);

        if (change === "changed")
            writeFileSync(file, "throw new Error('changed');");

        if (change === "added")
            writeFileSync(
                join(dirname(file), "extra.mjs"),
                "throw new Error('added');"
            );

        if (change === "missing") rmSync(file);

        if (change === "symlink") {
            const saved = `${file}.saved`;
            renameSync(file, saved);
            symlinkSync(saved, file);
        }

        expect(() => snapshotCaptured(at.config, entry, captured)).toThrow(
            /snapshot.*changed/
        );
    }
);
