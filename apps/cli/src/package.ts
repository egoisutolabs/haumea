// The installed `haumea` package: its version, and where its copy of the dashboard's page is.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The version of the command. */
export const version = (): string =>
    Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.Struct({ version: Schema.String }))
    )(readFileSync(at("../package.json"), "utf8")).version;

/**
 * The directory of the built dashboard: `web/` in an installed package, the dashboard app's build in a checkout.
 * Nothing when it is not built.
 */
export const dashboardFiles = (): string | undefined =>
    [at("../web"), at("../../web/dist")].find((directory) =>
        existsSync(`${directory}/index.html`)
    );
