// Put the built dashboard into the `haumea` package (apps/cli/web), so that an installed command has its page.
import { cpSync, existsSync } from "node:fs";
import { join } from "node:path";
import { replaceDirectory } from "./swap.mjs";

const built = join(process.cwd(), "../web/dist");
const target = join(process.cwd(), "web");

if (!existsSync(join(built, "index.html"))) {
    console.error(
        "The dashboard is not built: run the build of apps/web first."
    );
    process.exit(1);
}

// The page's files are replaced one by one: a haumea that serves from this checkout never finds one gone.
replaceDirectory(target, (directory) =>
    cpSync(built, directory, { recursive: true })
);

console.log("apps/cli/web: the dashboard's page");
