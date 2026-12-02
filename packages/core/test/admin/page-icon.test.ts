// The dashboard's page names an icon, and the listener serves it: a browser that asks for the icon of the page
// gets the picture, not a 404 (B10 of the dashboard review).
import {
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpRouter } from "effect/http";
import { afterAll, expect, it } from "vitest";
import { pageRoutes } from "../../src/admin/server.ts";

const dist = mkdtempSync(join(tmpdir(), "haumea-page-"));

afterAll(() => rmSync(dist, { recursive: true, force: true }));

/** The page's own source: what the build makes `index.html` of the dashboard from. */
const source = readFileSync(
    new URL("../../../../apps/web/index.html", import.meta.url),
    "utf8"
);

const asked = async (path: string) => {
    const { handler, dispose } = HttpRouter.toWebHandler(pageRoutes(dist), {
        disableLogger: true,
    });

    try {
        return await handler(new Request(`http://localhost:3979${path}`));
    } finally {
        void dispose();
    }
};

it("names an icon in the page's source, as a file of the app that the build makes an asset of", () => {
    const link = /<link[^>]*rel="icon"[^>]*>/.exec(source)?.[0] ?? "";

    expect(link).toContain('type="image/svg+xml"');
    expect(/href="([^"]+)"/.exec(link)?.[1]).toBe("/src/assets/icon.svg");
    expect(
        readFileSync(
            new URL(
                "../../../../apps/web/src/assets/icon.svg",
                import.meta.url
            ),
            "utf8"
        )
    ).toContain("<svg");
});

it("serves the icon that the built page links to, as an SVG picture", async () => {
    // What the build writes: the page with the link to the icon under its content name.
    mkdirSync(join(dist, "assets"));
    writeFileSync(
        join(dist, "assets", "icon-abc123.svg"),
        "<svg xmlns='http://www.w3.org/2000/svg'/>"
    );
    writeFileSync(
        join(dist, "index.html"),
        '<!doctype html><link rel="icon" type="image/svg+xml" href="/assets/icon-abc123.svg"><div id="root"></div>'
    );

    const page = await asked("/");
    const href = /rel="icon"[^>]*href="([^"]+)"/.exec(await page.text())?.[1];

    expect(href).toBe("/assets/icon-abc123.svg");

    const icon = await asked(href ?? "/none");

    expect(icon.status).toBe(200);
    expect(icon.headers.get("content-type")).toBe("image/svg+xml");
    expect(await icon.text()).toContain("<svg");

    // A name the build did not make is no file of the disk: it is not found.
    expect((await asked("/assets/..%2Findex.html")).status).toBe(404);
    expect((await asked("/favicon.ico")).status).toBe(404);
});
