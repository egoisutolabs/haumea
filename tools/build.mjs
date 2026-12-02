// Build the package of the current directory: `src/**/*.ts` to `dist/**/*.js`, with the types taken out.
// The code uses only syntax that can be erased, so Node's own stripper is the whole compiler. A published package
// runs from `dist`, because Node does not strip types of files under `node_modules`.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join, relative } from "node:path";
import { replaceDirectory } from "./swap.mjs";

const source = join(process.cwd(), "src");
const output = join(process.cwd(), "dist");

// A relative import of a `.ts` file becomes one of the `.js` file next to it. An import of another package keeps
// its name: that package's `exports` lead to its own built files.
const RELATIVE = /((?:from|import)\s*\(?\s*")(\.{1,2}\/[^"]+)\.ts(")/g;

const files = readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => join(entry.parentPath, entry.name));

// The new tree is complete before its files replace the old ones: a command that runs meanwhile never finds a
// file gone (`swap.mjs`).
replaceDirectory(output, (directory) => {
    for (const file of files) {
        const target = join(directory, relative(source, file)).replace(
            /\.ts$/,
            ".js"
        );

        const code = stripTypeScriptTypes(readFileSync(file, "utf8"), {
            mode: "strip",
        });

        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, code.replace(RELATIVE, "$1$2.js$3"));
    }
});

console.log(
    `${relative(join(process.cwd(), "../.."), output)}: ${files.length} files`
);
