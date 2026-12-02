// Run the `haumea` command from this checkout's sources in a child process, whatever is in `dist`. A test starts
// it with `--import runtime-source-loader.mjs`, so the workspace packages resolve to their sources too.
const { start } = await import("../../src/cli/main.ts");

await start();
