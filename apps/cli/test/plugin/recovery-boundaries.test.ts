// Own optional-file and repeated-failure boundaries of publication recovery.
import * as fs from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { installedVersion } from "../../src/cli/plugin/install.ts";
import {
    publicationPath,
    recoverPublication,
    discardPluginStage,
    publishDependencyTree,
} from "../../src/cli/plugin/update.ts";
import { publicationHome } from "./publication-home.ts";

it("restores other files after one rollback move fails and keeps the remaining backup for retry", async () => {
    const at = await publicationHome();
    expect(() =>
        publishDependencyTree(at.directory, at.stage, {
            rename: (from, to) => {
                if (
                    from === join(at.stage, "plugins.lock.json") ||
                    (from === join(at.directory, "package-lock.json") &&
                        to === join(at.stage, "package-lock.json"))
                )
                    throw new Error("move refused");
                fs.renameSync(from, to);
            },
        })
    ).toThrow("Restoration is incomplete");
    expect(installedVersion(at.directory, "rota")).toBe("1.0.0");
    const backup = join(at.stage, "previous", "package-lock.json");
    expect(fs.readFileSync(backup, "utf8")).toBe("old npm record");
    discardPluginStage(at.stage);
    expect(fs.existsSync(backup)).toBe(true);
    recoverPublication(at.directory, at.stage);
    recoverPublication(at.directory, at.stage);
    expect(at.snapshot()).toEqual(at.before);
});

it("restores removed manifests and removes newly introduced ones when committing fails", async () => {
    const at = await publicationHome();
    fs.rmSync(join(at.directory, "package-lock.json"));
    fs.rmSync(join(at.stage, "npm-shrinkwrap.json"));
    let records = 0;
    expect(() =>
        publishDependencyTree(at.directory, at.stage, {
            rename: (from, to) => {
                if (to === publicationPath(at.stage) && ++records === 2)
                    throw new Error("commit refused");
                fs.renameSync(from, to);
            },
        })
    ).toThrow("commit refused");
    expect(installedVersion(at.directory, "rota")).toBe("1.0.0");
    expect(fs.existsSync(join(at.directory, "package-lock.json"))).toBe(false);
    expect(
        fs.readFileSync(join(at.directory, "npm-shrinkwrap.json"), "utf8")
    ).toBe("old npm record");
});

it("refuses a damaged publication record without deleting staging or touching live files", async () => {
    const at = await publicationHome();
    fs.writeFileSync(
        publicationPath(at.stage),
        JSON.stringify({
            version: 1,
            committed: false,
            entries: [{ name: "../outside", previous: true, candidate: true }],
        })
    );
    expect(() => recoverPublication(at.directory, at.stage)).toThrow();
    discardPluginStage(at.stage);
    expect(fs.existsSync(at.stage)).toBe(true);
    expect(at.snapshot()).toEqual(at.before);
});
