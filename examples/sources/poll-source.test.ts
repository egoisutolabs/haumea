// One turn of the poll at a time, with the kit's `pollSource`: the first turn has no cursor, the next one starts
// from the cursor the first kept, and a failed turn keeps the cursor where it was.
import { it } from "@effect/vitest";
import { loadPlugin, pollSource } from "@haumea/core/testing";
import { Effect } from "effect";
import { afterEach, expect, vi } from "vitest";

const settings = { endpoint: "https://tracker.test", token: "tracker-token" };

afterEach(() => vi.unstubAllGlobals());

/** A tracker with these issues: it answers the ones after the id the request names. */
const tracker = (issues: ReadonlyArray<{ id: number; title: string }>) => {
    const asked: Array<string> = [];
    const state = { down: false };

    vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async (url) => {
            asked.push(String(url));

            if (state.down) return new Response(null, { status: 503 });

            const after = Number(
                new URL(String(url)).searchParams.get("after")
            );

            return Response.json(
                issues.flatMap((issue) =>
                    issue.id > after ? [{ ...issue, author: "ana" }] : []
                )
            );
        })
    );

    return { asked, state };
};

it.effect(
    "admits the new issues of each turn, and starts the next turn from the cursor it kept",
    () =>
        Effect.gen(function* () {
            const issues = [
                { id: 1, title: "Checkout is slow" },
                { id: 2, title: "Login fails" },
            ];

            const { asked } = tracker(issues);

            const plugin = yield* loadPlugin(
                new URL("./poll-source.mjs", import.meta.url)
            );

            const [kind] = plugin.sources;

            if (kind === undefined) throw new Error("Missing Source");

            const first = yield* pollSource(kind, settings, "issues");

            expect(first.stored).toBe(2);
            expect(first.admitted).toMatchObject([
                {
                    id: "issues:issue-1",
                    threads: ["issues:issue/1"],
                    text: "Checkout is slow",
                    actor: { id: "ana", human: true },
                },
                { id: "issues:issue-2", text: "Login fails" },
            ]);

            // Nothing new: no event, and the cursor stays.
            expect((yield* pollSource(kind, settings, "issues")).stored).toBe(
                0
            );

            issues.push({ id: 3, title: "Search is down" });

            const third = yield* pollSource(kind, settings, "issues");

            expect(third.admitted.map((trigger) => trigger.id)).toEqual([
                "issues:issue-3",
            ]);
            expect(asked).toEqual([
                "https://tracker.test/issues?after=0",
                "https://tracker.test/issues?after=2",
                "https://tracker.test/issues?after=2",
            ]);
        })
);

it.effect(
    "fails a turn that the tracker refused with its reason, and asks again from the same cursor",
    () =>
        Effect.gen(function* () {
            const { asked, state } = tracker([
                { id: 7, title: "Disk is full" },
            ]);

            const plugin = yield* loadPlugin(
                new URL("./poll-source.mjs", import.meta.url)
            );

            const [kind] = plugin.sources;

            if (kind === undefined) throw new Error("Missing Source");

            state.down = true;

            const failure = yield* Effect.flip(pollSource(kind, settings));

            expect(failure.message).toBe("The tracker answered 503.");

            state.down = false;
            expect((yield* pollSource(kind, settings)).stored).toBe(1);
            expect(asked).toEqual([
                "https://tracker.test/issues?after=0",
                "https://tracker.test/issues?after=0",
            ]);
        })
);
