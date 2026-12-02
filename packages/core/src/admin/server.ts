// The operator's dashboard: a second HTTP listener on the loopback address only (dsh's panel and its loopback API).
// No other machine can reach it; a person opens it through a tunnel they already have (`kubectl port-forward`, `ssh
// -L`). `http.adminPort` sets its port; 0 turns it off. The page is the built React app of `apps/web` (`apps/web/dist`).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { NodeHttpServer } from "@effect/platform-node";
import { Context, Effect, Layer } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { HaumeaConfig } from "../app/config.ts";
import { activityRoutes } from "./activity.ts";
import { adminRoutes } from "./api.ts";
import { askRoutes } from "./ask.ts";
import { lessonRoutes } from "./lessons.ts";
import { policyRoutes } from "./policy.ts";
import { pluginRoutes } from "./plugins.ts";
import { settingsRoutes } from "./settings.ts";

/** The dashboard's default port. The Sources' port is 3978. */
export const ADMIN_PORT = 3979;

/**
 * The directory of the built page (the dashboard app). The runtime does not have the page: the `haumea` command
 * knows where its copy is, and gives it. Not given: the listener serves the API and a note.
 */
export const DashboardFiles = Context.Reference<string | undefined>(
    "haumea/DashboardFiles",
    { defaultValue: () => undefined }
);

const TYPES = new Map([
    [".js", "text/javascript; charset=utf-8"],
    [".css", "text/css; charset=utf-8"],
    [".svg", "image/svg+xml"],
    [".woff2", "font/woff2"],
    [".png", "image/png"],
    [".ico", "image/x-icon"],
    [".json", "application/json"],
]);

/** The page loads nothing from another site, and no other site may frame it. */
const POLICY =
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const NOT_BUILT =
    "<!doctype html><title>haumea</title><p>The dashboard is not built. Run <code>pnpm install</code> and <code>pnpm build</code> in the haumea checkout, then start haumea again. The API of the dashboard answers under <code>/api</code>.</p>";

/**
 * The files of the built app, read one time: the page and its assets by name. A request names an asset, never a
 * path on the disk, so no request can read another file.
 */
const built = (dist: string | undefined) => {
    const assets = new Map<string, { body: Uint8Array; type: string }>();

    if (dist === undefined || !existsSync(join(dist, "index.html")))
        return { page: NOT_BUILT, assets };

    const directory = join(dist, "assets");

    for (const name of existsSync(directory) ? readdirSync(directory) : [])
        assets.set(name, {
            body: readFileSync(join(directory, name)),
            type: TYPES.get(extname(name)) ?? "application/octet-stream",
        });

    return { page: readFileSync(join(dist, "index.html"), "utf8"), assets };
};

/**
 * The page and its assets, as routes: `/` and `/assets/<name>`. The page's icon is one of the assets, so a
 * browser's request for it is answered and not a 404.
 */
export const pageRoutes = (dist?: string) => {
    const app = built(dist);

    return Layer.mergeAll(
        HttpRouter.add(
            "GET",
            "/",
            HttpServerResponse.text(app.page, {
                contentType: "text/html; charset=utf-8",
                headers: {
                    "content-security-policy": POLICY,
                    "cache-control": "no-store",
                },
            })
        ),
        HttpRouter.add(
            "GET",
            "/assets/:name",
            Effect.map(HttpRouter.params, (params) => {
                const asset = app.assets.get(params["name"] ?? "");

                return asset === undefined
                    ? HttpServerResponse.empty({ status: 404 })
                    : HttpServerResponse.uint8Array(asset.body, {
                          contentType: asset.type,
                          // The build names each asset by its content, so it never changes.
                          headers: {
                              "cache-control":
                                  "public, max-age=31536000, immutable",
                          },
                      });
            })
        )
    );
};

/** The page, its assets and the API, as routes for a listener on `port`. */
export const dashboard = (port: number, dist?: string) =>
    Layer.mergeAll(
        adminRoutes(port),
        activityRoutes(port),
        askRoutes(port),
        settingsRoutes(port),
        pluginRoutes(port),
        policyRoutes(port),
        lessonRoutes(port),
        pageRoutes(dist)
    );

/** The dashboard's listener, from the config. It binds 127.0.0.1 and nothing else. */
export const AdminServer = Layer.unwrap(
    Effect.gen(function* () {
        const config = yield* HaumeaConfig;
        const port = config.http?.adminPort ?? ADMIN_PORT;

        if (port === 0) return Layer.empty;

        return HttpRouter.serve(dashboard(port, yield* DashboardFiles), {
            disableLogger: true,
        }).pipe(
            Layer.provide(
                NodeHttpServer.layer(() => createServer(), {
                    port,
                    host: "127.0.0.1",
                })
            )
        );
    })
);
