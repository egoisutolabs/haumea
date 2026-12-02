// Keep the two publication operations distinct at their caller boundary.
import { expect, it } from "vitest";
import * as file from "../../src/cli/plugin/new.ts";
import * as stage from "../../src/cli/plugin/update.ts";
import * as types from "../../src/cli/plugin/types.ts";

it("names each publication operation and exposes the editor preparation directly", () => {
    expect(file).toHaveProperty("publishPluginFile", expect.any(Function));
    expect(stage).toHaveProperty("publishDependencyTree", expect.any(Function));
    expect(file).not.toHaveProperty("publishPlugin");
    expect(stage).not.toHaveProperty("publishPlugin");
    expect(types).not.toHaveProperty("pluginTypes");
});
