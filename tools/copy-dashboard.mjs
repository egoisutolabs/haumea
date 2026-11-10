// Put the built dashboard into the `haumea` package (apps/cli/web), so that an installed command has its page.
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

const built = join(process.cwd(), "../web/dist");
const target = join(process.cwd(), "web");

if (!existsSync(join(built, "index.html"))) {
    console.error(
        "The dashboard is not built: run the build of apps/web first."
    );
    process.exit(1);
}

rmSync(target, { recursive: true, force: true });

cpSync(built, target, { recursive: true });

console.log("apps/cli/web: the dashboard's page");
