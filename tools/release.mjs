// Make the release of haumea: one directory that holds the `haumea` command with everything it needs, and a
// tarball of it. Run `pnpm release` (it builds first). A person unpacks it and runs `bin/haumea.mjs`; the container
// copies it. Publishing the packages to a registry (`pnpm -r publish`) is another way, and needs no file here.
import { execFileSync } from "node:child_process";
import {
    readdirSync,
    readFileSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const out = join(root, "release", "haumea");

rmSync(join(root, "release"), { recursive: true, force: true });

execFileSync(
    "pnpm",
    ["--filter", "haumea", "deploy", "--prod", "--legacy", out],
    { cwd: root, stdio: "inherit" }
);

// The deploy leaves the checkout marked as an install without the development packages. Mark it whole again, or
// the next `pnpm` command of the checkout asks to install.
execFileSync("pnpm", ["install", "--frozen-lockfile", "--offline"], {
    cwd: root,
    stdio: "ignore",
    env: { ...process.env, CI: "true" },
});

// A deployed package keeps the manifest of the checkout, whose `exports` lead to the TypeScript sources. Node
// does not strip types under `node_modules`, so each package gets the `exports` it is published with: `dist`.
const scope = join(out, "node_modules", "@haumea");

const packages = [
    out,
    ...readdirSync(scope).map((name) => realpathSync(join(scope, name))),
];

for (const directory of packages) {
    const file = join(directory, "package.json");
    const manifest = JSON.parse(readFileSync(file, "utf8"));

    manifest.exports = manifest.publishConfig.exports;
    writeFileSync(file, `${JSON.stringify(manifest, null, 4)}\n`);
}

const { version } = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));
const tarball = `haumea-${version}.tgz`;

execFileSync("tar", ["-czf", tarball, "haumea"], {
    cwd: join(root, "release"),
});

console.log(`release/haumea (the directory) and release/${tarball}`);
