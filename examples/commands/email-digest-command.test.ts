// Check the digest a person reads, and the clear errors when a setting or a secret is missing.
import { loadPlugin, runCommand, run } from "@haumea/core/testing";
import { afterEach, expect, it, vi } from "vitest";

const plugin = () =>
    run(loadPlugin(new URL("./email-digest-command.mjs", import.meta.url)));

const context = {
    secrets: { DIGEST_TOKEN: "digest-secret" },
    settings: (id: string) =>
        id === "pager"
            ? { endpoint: "https://pager.test", secret: "other" }
            : undefined,
};

afterEach(() => vi.unstubAllGlobals());

it("prints one line for each counter of the named Source's service", async () => {
    const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json({ alerts: 12, acknowledged: 9 }));

    vi.stubGlobal("fetch", fetcher);
    expect(
        await run(runCommand(await plugin(), "digest", ["pager"], context))
    ).toEqual(["Digest for pager", "alerts: 12", "acknowledged: 9"]);
    // The request carries the signal of the command's Effect, so an interruption aborts it.
    expect(fetcher).toHaveBeenCalledWith("https://pager.test/counters", {
        signal: expect.any(AbortSignal),
        headers: { authorization: "Bearer digest-secret" },
    });
});

it("fails with what to do when the Source or the secret is missing", async () => {
    const fetcher = vi.fn<typeof fetch>();

    vi.stubGlobal("fetch", fetcher);
    const loaded = await plugin();

    await expect(
        run(runCommand(loaded, "digest", ["missing"], context))
    ).rejects.toThrow('No Source "missing" with an endpoint.');
    await expect(
        run(runCommand(loaded, "digest", [], context))
    ).rejects.toThrow("No Source");
    await expect(
        run(
            runCommand(loaded, "digest", ["pager"], { ...context, secrets: {} })
        )
    ).rejects.toThrow("haumea secret set DIGEST_TOKEN");
    expect(fetcher).not.toHaveBeenCalled();
});

it("fails when the service refuses or answers something that is no counter", async () => {
    const fetcher = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(new Response(null, { status: 403 }))
        .mockResolvedValueOnce(Response.json({ alerts: "many" }));

    vi.stubGlobal("fetch", fetcher);
    const loaded = await plugin();

    await expect(
        run(runCommand(loaded, "digest", ["pager"], context))
    ).rejects.toThrow("The service answered 403.");
    await expect(
        run(runCommand(loaded, "digest", ["pager"], context))
    ).rejects.toThrow();
});
