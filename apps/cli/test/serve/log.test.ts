// What `haumea serve` prints while it runs (`serve/log.ts`): by default only warnings and errors, one plain line
// each; every line in the raw form when `HAUMEA_LOG` asks for it.
import { Cause, Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decisionLines, QUIET_MS } from "../../src/serve/decision-lines.ts";
import { plainLine, rawLog, ServeLog } from "../../src/serve/log.ts";

afterEach(() => {
    vi.restoreAllMocks();
});

/** Run `logged` under the log of `haumea serve` in `env`. Answers the lines for a person, and every other line. */
const printed = async (
    env: Readonly<Record<string, string | undefined>>,
    logged: Effect.Effect<void>
) => {
    const plain = vi.spyOn(console, "error").mockImplementation(() => {});
    const raw = vi.spyOn(console, "log").mockImplementation(() => {});

    await Effect.runPromise(logged.pipe(Effect.provide(ServeLog(env))));

    return {
        plain: plain.mock.calls.map((call) => String(call[0])),
        raw: raw.mock.calls.map((call) => call.map(String).join(" ")),
    };
};

describe("the log of haumea serve", () => {
    it.each([
        ["info", "info"],
        [" DEBUG ", "debug"],
        ["warn", undefined],
        ["", undefined],
        [undefined, undefined],
    ])("reads HAUMEA_LOG=%s as %s", (value, level) => {
        expect(rawLog({ HAUMEA_LOG: value })).toBe(level);
    });

    it("prints a warning as one line: the sentence first, then each field by name", async () => {
        const { plain, raw } = await printed(
            {},
            Effect.logWarning("The Source teams did not answer", {
                error: "the token is refused",
                status: 401,
                source: "teams",
            })
        );

        expect(plain).toEqual([
            "! The Source teams did not answer: the token is refused, status: 401, source: teams",
        ]);
        expect(raw).toEqual([]);
    });

    it("prints nothing of what is no warning", async () => {
        const { plain, raw } = await printed(
            {},
            Effect.andThen(Effect.logInfo("started"), Effect.logDebug("detail"))
        );

        expect(plain).toEqual([]);
        expect(raw).toEqual([]);
    });

    it("adds the first line of the failure that came with an error, and no stack", async () => {
        const { plain } = await printed(
            {},
            Effect.logError(
                "The reply was not sent",
                Cause.fail(new Error("the channel is closed\nsecond line"))
            )
        );

        expect(plain).toHaveLength(1);
        expect(plain[0]).toMatch(
            /^! The reply was not sent: .*the channel is closed$/
        );
        expect(plain[0]).not.toMatch(/\n|\s+at /);
    });

    it("shows a logged value that is no text or field list as its text", async () => {
        const { plain } = await printed(
            {},
            Effect.logWarning("Retry", 3, ["a", "b"], new Date(0))
        );

        expect(plain).toEqual([
            `! Retry: 3: ["a","b"]: ${String(new Date(0))}`,
        ]);
    });

    it("prints every line raw with HAUMEA_LOG=info, and the debug lines only with HAUMEA_LOG=debug", async () => {
        const both = Effect.andThen(
            Effect.logInfo("started the Engine"),
            Effect.logDebug("read 3 rows")
        );

        const info = await printed({ HAUMEA_LOG: "info" }, both);

        expect(info.plain).toEqual([]);
        expect(info.raw.join("\n")).toContain("started the Engine");
        expect(info.raw.join("\n")).not.toContain("read 3 rows");
        vi.restoreAllMocks();

        const debug = await printed({ HAUMEA_LOG: "debug" }, both);

        expect(debug.raw.join("\n")).toContain("started the Engine");
        expect(debug.raw.join("\n")).toContain("read 3 rows");
    });

    it("prints one plain line for a message that started no work for a reason a setting changes, with its sentence", async () => {
        const decision = (fields: Record<string, string>) =>
            Effect.logInfo("decision", { trigger: "ci:1", ...fields });

        const { plain, raw } = await printed(
            {},
            Effect.all([
                decision({
                    source: "ci",
                    kind: "ignore",
                    reason: "bot_not_listed",
                    message:
                        "This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins",
                }),
                // Accepted work is quiet, and so is the routine of a conversation.
                decision({ source: "ci", kind: "accept", reason: "asked" }),
                decision({
                    source: "ops",
                    kind: "ignore",
                    reason: "not_addressed",
                    message: "The message was not addressed to haumea.",
                }),
                // The model's own ignore has no code and no sentence of the Policy.
                decision({
                    source: "ops",
                    kind: "ignore",
                    reason: "small talk",
                }),
            ])
        );

        expect(plain).toEqual([
            "- ci: a message started no work. This sender is a machine that is not on the bots list of ci. Add it: haumea policy bot ci jenkins",
        ]);
        expect(raw).toEqual([]);
    });

    it("prints one line a minute for each Source and reason, and then says how many more there were", () => {
        const line = decisionLines();

        const refused = (source: string, reason: string) => ({
            source,
            kind: "ignore",
            reason,
            message: `Sentence of ${reason}.`,
        });

        const start = Date.parse("2026-12-01T10:00:00Z");

        expect(line(refused("ci", "mode_off"), start)).toBe(
            "- ci: a message started no work. Sentence of mode_off."
        );

        // A flood of the same: nothing more in this minute.
        for (let event = 1; event <= 500; event++)
            expect(
                line(refused("ci", "mode_off"), start + event * 100)
            ).toBeUndefined();

        // Another reason and another Source each have their own line.
        expect(line(refused("ci", "no_enabled_rule"), start + 5)).toContain(
            "Sentence of no_enabled_rule."
        );
        expect(line(refused("alerts", "mode_off"), start + 6)).toContain(
            "- alerts: a message started no work."
        );

        expect(line(refused("ci", "mode_off"), start + QUIET_MS)).toBe(
            "- ci: a message started no work. Sentence of mode_off. (500 more like it from ci since the last line)"
        );
        expect(line(refused("ci", "mode_off"), start + 2 * QUIET_MS)).toBe(
            "- ci: a message started no work. Sentence of mode_off."
        );
    });

    it("leaves an empty part out of a line", () => {
        expect(plainLine(["", "Saved"], "")).toBe("! Saved");
        expect(plainLine(["Saved"], "the disk is full")).toBe(
            "! Saved: the disk is full"
        );
    });

    it("prints one line for a model request that failed, not two, and the same warning once a minute", async () => {
        const cause =
            "The model endpoint http://127.0.0.1:1/v1 did not answer.";

        const failed = Effect.andThen(
            Effect.logWarning("model request failed", {
                role: "assessor",
                error: cause,
            }),
            Effect.logWarning("model call failed", {
                error: cause,
                retryable: true,
            })
        );

        const { plain } = await printed(
            {},
            Effect.andThen(failed, Effect.andThen(failed, failed))
        );

        expect(plain).toEqual([
            `! model request failed: role: assessor, ${cause}`,
        ]);
    });

    it("prints one line for a message that was not judged, with the cause and what to do", async () => {
        const { plain } = await printed(
            {},
            Effect.logInfo("decision", {
                trigger: "ci:1",
                source: "ci",
                kind: "unavailable",
                reason: "The model endpoint did not answer.",
            })
        );

        expect(plain).toEqual([
            "- ci: a message was not judged, and started no work: The model endpoint did not answer. It is kept: judge it again from the dashboard's Overview when the model answers.",
        ]);
    });
});
