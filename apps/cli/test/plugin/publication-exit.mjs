// Cut a real publication process after a selected rename, without running its rollback.
import { renameSync } from "node:fs";
import {
    publishDependencyTree,
    recoverPublication,
} from "../../src/cli/plugin/update.ts";

const [directory, stage, stop, mode] = process.argv.slice(2);
let moves = 0;
const run = mode === "recover" ? recoverPublication : publishDependencyTree;

run(directory, stage, {
    rename: (from, to) => {
        renameSync(from, to);

        if (++moves === Number(stop)) process.exit(91);
    },
});
