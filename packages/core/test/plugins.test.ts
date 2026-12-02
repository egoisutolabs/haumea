// Tests of plugins: a file in the operator's setup adds a Source kind, with no change of haumea's code.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect, Layer, Option, Result, type Schema } from "effect";
import { FetchHttpClient, HttpRouter } from "effect/http";
import { describe, expect, it } from "vitest";
import { pluginFiles } from "../src/app/home.ts";
import type { Trigger } from "../src/core/models/trigger.ts";
import { loadPlugins } from "../src/plugins/load.ts";
import { collectingInbox } from "../src/sources/inbox.ts";

const PAGER = `
export const sent = [];
export default (haumea) =>
    haumea.source({
        kind: "pager",
        description: "A pager.",
        settings: haumea.Schema.Struct({ secret: haumea.Schema.String }),
        secret: (settings) => settings.secret,
        receive: (body) =>
            haumea.Effect.sync(() => body.noise
                ? undefined
                : {
                      id: body.id,
                      thread: body.room,
                      text: body.text,
                      actor: { id: body.from, human: true },
                      addressed: "direct",
                  }),
        send: (message) => haumea.Effect.promise(async () => {
            if (message.text === "fail") throw new Error("pager is down");
            sent.push(message);
        }),
    });
`;

/** A setup directory with plugin files, and the path of its config. */
const setup = (files: Readonly<Record<string, string>>) => {
    const directory = mkdtempSync(join(tmpdir(), "haumea-plugins-"));

    mkdirSync(join(directory, "plugins"));

    for (const [name, text] of Object.entries(files))
        writeFileSync(join(directory, "plugins", name), text);

    return join(directory, "haumea.json");
};

/** The Source kinds of the plugin files of a setup. */
const kindsOf = async (files: Readonly<Record<string, string>>) =>
    (
        await Effect.runPromise(
            loadPlugins({ files: pluginFiles(setup(files), []) })
        )
    ).flatMap((plugin) => plugin.sources);

const pager = async () => {
    const [kind] = await kindsOf({ "pager.mjs": PAGER });

    return Effect.runPromise(
        Option.getOrThrow(Option.fromNullishOr(kind)).load("oncall", {
            secret: "s3cret",
        })
    );
};

it("refuses an instance that receives events and has no secret, with the reason", async () => {
    const [kind] = await kindsOf({ "pager.mjs": PAGER });

    const loaded = await Effect.runPromise(
        Effect.result(
            Option.getOrThrow(Option.fromNullishOr(kind)).load("oncall", {
                secret: "",
            })
        )
    );

    expect(Result.isFailure(loaded) && loaded.failure.message).toContain(
        "has no secret"
    );
});

const post = async (token: string, body: Schema.Json) => {
    const admitted: Array<Trigger> = [];
    const loaded = await pager();

    const { handler, dispose } = HttpRouter.toWebHandler(
        Option.getOrThrow(Option.fromNullishOr(loaded.routes)).pipe(
            Layer.provide(
                Layer.mergeAll(collectingInbox(admitted), FetchHttpClient.layer)
            )
        ),
        { disableLogger: true }
    );

    const response = await handler(
        new Request("http://haumea/sources/oncall", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-haumea-token": token,
            },
            body: JSON.stringify(body),
        })
    );

    await dispose();

    return { status: response.status, admitted };
};

describe("plugins", () => {
    it("loads every file of the setup's plugins directory, and the files the config names", () => {
        const config = setup({ "b.mjs": "", "a.ts": "", "notes.md": "" });
        const found = pluginFiles(config, ["./extra/c.mjs"]);

        expect(
            found.map((file) => file.split("/").slice(-2).join("/"))
        ).toEqual(["extra/c.mjs", "plugins/a.ts", "plugins/b.mjs"]);
    });

    it("stores a plugin's event as a Trigger of its own instance, whatever the event says", async () => {
        const body = { id: "p1", room: "r7", from: "alice", text: "help" };
        const { status, admitted } = await post("s3cret", body);

        expect(status).toBe(202);
        expect(admitted).toEqual([
            expect.objectContaining({
                id: "oncall:p1",
                source: "oncall",
                threads: ["oncall:r7"],
                actor: {
                    source: "oncall",
                    id: "alice",
                    human: true,
                    name: "alice",
                },
                addressed: "direct",
                channels: [{ source: "oncall", address: "r7" }],
            }),
        ]);
    });

    it("refuses a request without the secret, drops what the plugin drops, and refuses an event with no thread", async () => {
        const body = { id: "p1", room: "r7", from: "alice", text: "help" };

        expect(await post("wrong", body)).toEqual({
            status: 401,
            admitted: [],
        });
        expect(await post("s3cret", { noise: true })).toEqual({
            status: 202,
            admitted: [],
        });
        expect(await post("s3cret", { id: "p2", text: "no room" })).toEqual({
            status: 400,
            admitted: [],
        });
    });

    it("sends through the plugin, and a send that throws is a failure the outbox tries again", async () => {
        const loaded = await pager();
        const channel = { source: "oncall", address: "r7" };

        const send = (text: string) =>
            Effect.gen(function* () {
                const sender = yield* Option.getOrThrow(
                    Option.fromNullishOr(loaded.channel)
                );

                return yield* sender
                    .send({ id: "m1", channel, text, purpose: "result" })
                    .pipe(Effect.result);
            }).pipe(Effect.scoped, Effect.provide(FetchHttpClient.layer));

        expect(Result.isSuccess(await Effect.runPromise(send("done")))).toBe(
            true
        );

        const failed = await Effect.runPromise(send("fail"));

        expect(JSON.stringify(failed)).toContain("pager is down");
    });

    it("stops the start for a plugin that is not one, or that takes the name of a kind that is there", async () => {
        const load = (text: string) =>
            Effect.runPromise(
                loadPlugins({
                    files: pluginFiles(setup({ "p.mjs": text }), []),
                }).pipe(Effect.flip)
            );

        expect((await load("export const x = 1;")).message).toContain(
            "default export is not a function"
        );
        expect(
            (await load(PAGER.replace('kind: "pager"', 'kind: "console"')))
                .message
        ).toContain('the Source kind "console", which is there already');
    });
});
