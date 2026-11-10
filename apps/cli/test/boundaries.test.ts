// Tests of the package boundaries: a Source plugin builds on one entry of the runtime, and the runtime names no
// plugin. They keep the plugins replaceable and the runtime free to change.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** Every package a file of `directory` imports, with the file. */
const imports = (directory: string) =>
    readdirSync(`${root}${directory}`, { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".ts"))
        .flatMap((file) =>
            [
                ...readFileSync(`${root}${directory}/${file}`, "utf8").matchAll(
                    /from\s+"(@haumea\/[^"]+)"/g
                ),
            ].map((match) => `${directory}/${file}: ${match[1]}`)
        );

describe("package boundaries", () => {
    it("lets a Source plugin import the runtime only through its plugin entry", () => {
        const plugins = readdirSync(`${root}plugins`);

        expect(plugins).toEqual(["datadog", "github", "teams", "webhook"]);

        const other = plugins
            .flatMap((name) => imports(`plugins/${name}/src`))
            .filter((line) => !line.endsWith(": @haumea/core/plugin"));

        expect(other).toEqual([]);
    });

    it("keeps every plugin package out of the runtime", () => {
        expect(imports("packages/core/src")).toEqual([]);
    });
});
