// Check that lines reach the file only between start and stop, and that they hold no arguments or results.
import { Effect, Exit, Scope } from "effect";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    loadPlugin,
    notifyActivity,
    run,
    startPlugin,
} from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

const folders: string[] = [];

afterEach(async () => {
    vi.useRealTimers();

    for (const folder of folders.splice(0))
        await rm(folder, { recursive: true });
});

it("appends a line for each call that ran and each notice, from start until stop", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(1_000));
    const folder = await mkdtemp(join(tmpdir(), "audit-log-"));

    folders.push(folder);
    const file = join(folder, "audit.jsonl");

    const plugin = await run(
        loadPlugin(new URL("./audit-log.mjs", import.meta.url), {
            settings: { "audit-log": { file } },
        })
    );

    const ran = (id: string) =>
        Effect.runPromise(
            plugin.hooks[0]?.toolResult?.({
                ticket: {
                    id: "ticket-1",
                    title: "Repair checkout",
                    source: "chat",
                },
                call: { id, tool: "deploy", args: { token: "ARGUMENT" } },
                tier: "confirm",
                purpose: "call",
                result: { text: "RESULT TEXT", isError: id === "call-2" },
            }) ?? Effect.void
        );

    const notice = (id: string) =>
        run(
            notifyActivity(plugin, {
                id,
                at: 2_000,
                kind: "ended",
                state: "done",
                title: "Repair checkout",
                text: "NOTICE TEXT",
                ticketId: "ticket-1",
            })
        );

    // Serving did not start yet: there is no file, and the line is dropped.
    await ran("call-0");

    // Serving starts: the plugin's scoped start opens the file, and closing the scope closes it.
    const scope = await Effect.runPromise(Scope.make());

    await Effect.runPromise(startPlugin(plugin).pipe(Scope.provide(scope)));

    await ran("call-1");
    await ran("call-2");
    await notice("ticket-1:ended");

    await Effect.runPromise(Scope.close(scope, Exit.void));
    // After the stop the file is closed, and a late hook fails nothing.
    await ran("call-3");
    await notice("late");

    const text = await readFile(file, "utf8");
    expect(
        text
            .trimEnd()
            .split("\n")
            .map((line) => JSON.parse(line))
    ).toEqual([
        {
            at: 1_000,
            kind: "tool",
            ticketId: "ticket-1",
            callId: "call-1",
            tool: "deploy",
            tier: "confirm",
            isError: false,
        },
        {
            at: 1_000,
            kind: "tool",
            ticketId: "ticket-1",
            callId: "call-2",
            tool: "deploy",
            tier: "confirm",
            isError: true,
        },
        {
            at: 2_000,
            kind: "ended",
            state: "done",
            ticketId: "ticket-1",
            id: "ticket-1:ended",
        },
    ]);
    expect(text).not.toMatch(/ARGUMENT|RESULT TEXT|NOTICE TEXT/);
});

it("needs the file in its settings", async () => {
    await expect(
        run(loadPlugin(new URL("./audit-log.mjs", import.meta.url)))
    ).rejects.toThrow("file");
});
