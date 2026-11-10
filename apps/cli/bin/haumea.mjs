#!/usr/bin/env node
// The `haumea` command. An installed package runs its built JavaScript; a checkout runs the TypeScript itself.
import { existsSync } from "node:fs";

// Node says that its SQLite is experimental on each start. That is not news for the person at the terminal.
const emitWarning = process.emitWarning;

process.emitWarning = (warning, ...rest) => {
    const type = rest[0]?.type ?? rest[0];

    if (type !== "ExperimentalWarning")
        emitWarning.call(process, warning, ...rest);
};

const built = new URL("../dist/cli/main.js", import.meta.url);

const { start } = await import(
    existsSync(built)
        ? built.href
        : new URL("../src/cli/main.ts", import.meta.url).href
);

await start();
