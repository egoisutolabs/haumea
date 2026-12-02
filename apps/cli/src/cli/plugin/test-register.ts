// Loaded by `haumea plugin test` before a test file (`node --import`): it makes the public entries of haumea,
// `@haumea/core/testing` and `@haumea/core/plugin`, and Effect resolve to the haumea that runs the command. A
// plugin lives in a home directory that has no `node_modules`, so without this a test there could not import the
// testing kit. The rule itself is core's (`plugins/host-imports.ts`): the loader uses the same one.

/** The address of core's `host-imports` module, of the haumea that started the tests. `haumea plugin test` sets it. */
const HOST = process.env["HAUMEA_PLUGIN_TEST_HOST"];

if (HOST !== undefined) {
    // SAFETY: the address names core's own module, which exports this one function.
    const { hostImports } = (await import(HOST)) as {
        readonly hostImports: (directory: string) => void;
    };

    // The tests run with the home as their working directory.
    hostImports(process.cwd());
}
