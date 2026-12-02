// What a declared failure of an Effect tool means to the host, by the tool's kind: of a tool that only reads it
// changed nothing; of a write it is an unknown outcome, unless the tool lists the error's tag in `changedNothing`.
// The records are checked on the memory Journal and on SQLite, and so is the lookup that follows an unknown one.
import { expect, it } from "@effect/vitest";
import { Data, Effect, Logger, Schema } from "effect";
import { describe } from "vitest";
import { callTool, loadPlugin } from "../../src/testing.ts";
import { RECORDS, toolRunFixture } from "../support/tool-run.ts";

class NoSuchAccount extends Data.TaggedError("NoSuchAccount")<{
    readonly message: string;
}> {}

class LedgerDown extends Data.TaggedError("LedgerDown")<{
    readonly message: string;
}> {}

type Fails = "NoSuchAccount" | "LedgerDown";

const failure = (
    fails: Fails
): Effect.Effect<never, NoSuchAccount | LedgerDown> =>
    fails === "NoSuchAccount"
        ? Effect.fail(new NoSuchAccount({ message: "No account 7." }))
        : Effect.fail(new LedgerDown({ message: "The ledger is down." }));

const Args = Schema.Struct({
    fails: Schema.Literals(["NoSuchAccount", "LedgerDown"]),
});

/** A ledger with one read and two writes; `lookups` counts what `reconcile` was asked. */
const ledger = (lookups: Array<string>, answer: "done" | "not done") =>
    loadPlugin(
        (haumea) =>
            haumea.plugin({
                name: "ledger",
                tools: [
                    haumea.tool({
                        name: "ledger_balance",
                        description: "Read a balance.",
                        parameters: Args,
                        readOnly: true,
                        run: ({ fails }) => failure(fails),
                    }),
                    haumea.tool({
                        name: "ledger_post",
                        description: "Post an entry.",
                        parameters: Args,
                        // The account is looked up before the entry is sent: that failure wrote nothing.
                        changedNothing: ["NoSuchAccount"],
                        run: ({ fails }) => failure(fails),
                        reconcile: ({ fails }) =>
                            Effect.sync(() => {
                                lookups.push(fails);

                                return answer;
                            }),
                    }),
                    haumea.tool({
                        name: "ledger_close",
                        description:
                            "Close the books. It forgot to classify its failures.",
                        parameters: Args,
                        run: ({ fails }) => failure(fails),
                    }),
                ],
            }),
        { name: "ledger" }
    );

/** A real Ticket with the ledger's tools, on the given records. */
const fixture = (kind: (typeof RECORDS)[number], answer: "done" | "not done") =>
    Effect.gen(function* () {
        const lookups: Array<string> = [];
        const plugin = yield* ledger(lookups, answer);

        const run = yield* toolRunFixture(kind, plugin.tools, {
            ledger_balance: "read",
            ledger_post: "auto",
            ledger_close: "auto",
        });

        return {
            ...run,
            lookups,
            call: (id: string, name: string, fails: Fails) =>
                run.call(id, name, { fails }),
        };
    });

for (const kind of RECORDS)
    describe(`a declared failure of an Effect tool, on ${kind}`, () => {
        it.effect("of a tool that only reads changed nothing", () =>
            Effect.gen(function* () {
                const h = yield* fixture(kind, "done");

                const output = yield* h.call(
                    "c1",
                    "ledger_balance",
                    "LedgerDown"
                );

                expect(output).toMatchObject({
                    isError: true,
                    text: "The ledger is down.",
                    data: { error: { tag: "LedgerDown" } },
                });
                expect(output.unknownOutcome).toBeUndefined();
                expect(
                    (yield* h.journal.outcome(h.ticket.id, "c1"))
                        ?.unknownOutcome
                ).toBeUndefined();
                expect(yield* h.unchecked).toEqual([]);
            })
        );

        it.effect(
            "of a write is an unknown outcome when the tool did not say that the tag changed nothing",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind, "done");

                    const output = yield* h.call(
                        "c1",
                        "ledger_close",
                        "NoSuchAccount"
                    );

                    expect(output).toMatchObject({
                        isError: true,
                        unknownOutcome: true,
                        text: "No account 7. The outcome of ledger_close is unknown: it may have taken effect. Check its effect before you call it again.",
                        data: { error: { tag: "NoSuchAccount" } },
                    });
                    expect(
                        yield* h.journal.outcome(h.ticket.id, "c1")
                    ).toMatchObject({
                        isError: true,
                        unknownOutcome: true,
                    });
                    // The Ticket names the call for a person: nobody assumed that nothing happened.
                    expect(yield* h.unchecked).toEqual(["c1"]);

                    // The tool has no lookup, so recovery leaves the call to the person.
                    yield* h.recover;
                    expect(yield* h.unchecked).toEqual(["c1"]);
                })
        );

        it.effect(
            "of a write changed nothing for a tag the tool lists, and is unknown for any other",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind, "done");

                    const refused = yield* h.call(
                        "c1",
                        "ledger_post",
                        "NoSuchAccount"
                    );

                    expect(refused).toMatchObject({
                        isError: true,
                        text: "No account 7.",
                    });
                    expect(refused.unknownOutcome).toBeUndefined();
                    expect(yield* h.unchecked).toEqual([]);

                    const lost = yield* h.call(
                        "c2",
                        "ledger_post",
                        "LedgerDown"
                    );

                    expect(lost.unknownOutcome).toBe(true);
                    expect(yield* h.unchecked).toEqual(["c2"]);
                    expect(h.lookups).toEqual([]);
                })
        );

        for (const answer of ["done", "not done"] as const)
            it.effect(
                `asks the tool's reconcile after an unknown failure, and closes the entry when it answers ${answer}`,
                () =>
                    Effect.gen(function* () {
                        const h = yield* fixture(kind, answer);

                        yield* h.call("c1", "ledger_post", "LedgerDown");
                        expect(yield* h.unchecked).toEqual(["c1"]);

                        yield* h.recover;

                        expect(h.lookups).toEqual(["LedgerDown"]);
                        expect(yield* h.unchecked).toEqual([]);
                        expect(
                            yield* h.journal.outcome(h.ticket.id, "c1")
                        ).toMatchObject({
                            reconciled: answer,
                            isError: answer === "not done",
                        });

                        // The saved answer stands: a second recovery asks nothing.
                        yield* h.recover;
                        expect(h.lookups).toEqual(["LedgerDown"]);
                    })
            );
    });

describe("a failure without a `_tag`, as a plugin in JavaScript can fail", () => {
    /** Each untagged value, the text the agent reads of it, and its name in the test. */
    const untagged: ReadonlyArray<
        readonly [string, string | number | object | undefined, string]
    > = [
        ["a plain text", "not found", "not found"],
        ["a number", 404, "404"],
        ["an object without a tag", { code: 7 }, '{"code":7}'],
        ["undefined", undefined, "The tool failed and gave no reason."],
        [
            "an Error without a tag",
            new Error("an Error without a tag"),
            "an Error without a tag",
        ],
    ];

    /** A tool of each kind that fails with what the test names, and the log of the host. */
    const failing = <Value>(value: Value) =>
        loadPlugin((haumea) =>
            haumea.plugin({
                name: "loose",
                tools: [
                    haumea.tool({
                        name: "loose_read",
                        description: "A read that fails without a tag.",
                        parameters: Schema.Struct({}),
                        readOnly: true,
                        // SAFETY: a plugin in JavaScript fails with any value; the type says only tagged ones.
                        run: () => Effect.fail(value) as never,
                    }),
                    haumea.tool({
                        name: "loose_write",
                        description: "A write that fails without a tag.",
                        parameters: Schema.Struct({}),
                        // SAFETY: as above.
                        run: () => Effect.fail(value) as never,
                    }),
                ],
            })
        );

    for (const [what, value, text] of untagged)
        it.effect(
            `a failure that is ${what} is a failed call with the plugin's own text, and has the tag Unknown in data`,
            () =>
                Effect.gen(function* () {
                    const plugin = yield* failing(value);
                    const lines: Array<string> = [];

                    const logged = Logger.layer([
                        Logger.make((options) =>
                            lines.push(JSON.stringify(options.message))
                        ),
                    ]);

                    const read = yield* callTool(plugin, "loose_read", {}).pipe(
                        Effect.provide(logged)
                    );

                    // A tool that only reads changed nothing: a failed call, not an unknown outcome.
                    expect(read).toMatchObject({
                        isError: true,
                        text,
                        data: { error: { tag: "Unknown" } },
                    });
                    expect(read.unknownOutcome).toBeUndefined();

                    const write = yield* callTool(
                        plugin,
                        "loose_write",
                        {}
                    ).pipe(Effect.provide(logged));

                    // A write's failure without a tag is in no list of tags: its outcome is unknown (invariant 5).
                    expect(write).toMatchObject({
                        unknownOutcome: true,
                        data: { error: { tag: "Unknown" } },
                    });
                    expect(write.text).toContain(text);
                    expect(write.text).toContain(
                        "The outcome of loose_write is unknown"
                    );

                    // The log holds the plugin's text and the tag, and no failure of the host's own code.
                    expect(lines.join("\n")).toContain(
                        JSON.stringify(text).slice(1, -1)
                    );
                    expect(lines.join("\n")).toContain('"tag":"Unknown"');
                    expect(lines.join("\n")).not.toMatch(
                        /TypeError|matchAll|it is not JSON/
                    );
                })
        );
});
