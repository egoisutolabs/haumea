// A full Source as one TypeScript file of a home, which has no `node_modules`: it imports the public entry and
// Effect, and `haumea plugin check` and `haumea plugin test` both load it with the host's own copies.
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import type { Context } from "../../src/cli/context.ts";
import { command } from "../../src/cli/main.ts";
import { haumea } from "../support/haumea-process.ts";

const PLUGIN = `// A signed Source with the full contract, in one file.
import { bodyLimited, defineSource, Inbox, listensToAll, routePath, signatureMatches, type Plugin, type Trigger } from "@haumea/core/plugin";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

const routes = (id: string, secret: string) =>
    Layer.unwrap(
        Effect.gen(function* () {
            const inbox = yield* Inbox;

            const handler = Effect.gen(function* () {
                const request = yield* HttpServerRequest.HttpServerRequest;
                const payload = yield* request.text;
                const signature = request.headers["x-signature"] ?? "";

                if (!signatureMatches({ algorithm: "sha256", secret, payload, signature }))
                    return HttpServerResponse.empty({ status: 401 });

                const trigger: Trigger = {
                    id: id + ":" + JSON.parse(payload).id,
                    source: id,
                    threads: [id + ":main"],
                    actor: { source: id, id: "", human: false },
                    scope: { row: "events", observed: true },
                    text: "signed",
                    channels: [],
                    at: new Date().toISOString(),
                };

                yield* inbox.admit(trigger);

                return HttpServerResponse.empty({ status: 202 });
            }).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 400 }))));

            return HttpRouter.add("POST", routePath("/signed/" + id), bodyLimited(handler));
        })
    );

const plugin: Plugin = () =>
    defineSource({
        kind: "signed",
        description: "A signed Source in one file.",
        settings: Schema.Struct({ secret: Schema.NonEmptyString }),
        make: ({ id, settings }) => ({
            route: "/signed/" + id,
            routes: routes(id, settings.secret),
            scope: listensToAll,
            notes: "none",
        }),
    });

export default plugin;
`;

const TEST = `import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { Inbox } from "@haumea/core/plugin";
import { loadPlugin, postSource, sourceInstance, run } from "@haumea/core/testing";
import { Effect } from "effect";

test("a signed event is admitted and an unsigned one is refused", async () => {
    const [kind] = (await run(loadPlugin(new URL("./signed.ts", import.meta.url)))).sources;
    const rawBody = '{"id": "e1"}';
    const signature = createHmac("sha256", "key").update(rawBody).digest("hex");

    assert.ok(kind);
    assert.equal(typeof Inbox.key, "string");
    assert.equal(await Effect.runPromise(Effect.succeed(1)), 1);
    assert.equal((await run(postSource(kind, { secret: "key" }, undefined, { rawBody }))).status, 401);
    const accepted = await run(postSource(kind, { secret: "key" }, undefined, { rawBody, headers: { "x-signature": signature } }));

    assert.equal(accepted.status, 202);
    assert.equal(accepted.admitted[0]?.id, "test:e1");
    assert.equal((await run(sourceInstance(kind, { secret: "key" }, "ops"))).route, "/signed/ops");
});
`;

it("checks and tests a full Source file that imports the public entry and Effect, with nothing installed", async () => {
    // `os.tmpdir()` is outside the repository: no `node_modules` is above the plugin files.
    const dir = fs.realpathSync(
        fs.mkdtempSync(join(tmpdir(), "haumea-full-source-"))
    );

    const config = join(dir, "haumea.json");
    const said: Array<string> = [];

    const context: Context = {
        env: { HAUMEA_HOME: dir, HAUMEA_CONFIG: config },
        cwd: dir,
        say: (text) => void said.push(text),
        readSecret: async () => "",
    };

    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    expect(await command(context, ["init"])).toBe(0);
    fs.mkdirSync(join(dir, "plugins"), { recursive: true });
    fs.writeFileSync(join(dir, "plugins", "signed.ts"), PLUGIN);
    fs.writeFileSync(join(dir, "plugins", "signed.test.ts"), TEST);

    expect(await command(context, ["plugin", "check"])).toBe(0);
    expect(said.join("\n")).toContain("signed");
    expect(said.join("\n")).not.toContain("Cannot find package");

    const ran = haumea(config, ["plugin", "test"]);

    expect(ran.output).toContain(
        "✔ a signed event is admitted and an unsigned one is refused"
    );
    expect(ran.output).toMatch(/pass 1\n.*fail 0/);
    expect(ran.status).toBe(0);
    expect(fs.existsSync(join(dir, "node_modules"))).toBe(false);
}, 120_000);
