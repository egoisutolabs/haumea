// The invariant: a write whose outcome is unknown is not done a second time. While a Ticket has a call of a tool
// that may or may not have happened, and nobody settled it, the host runs no new call of that tool for the Ticket,
// whatever the model asks; the person always hears of it from the host; and the Ticket cannot report its work as
// done. When the call is settled, by its tool's lookup or by a person, the tool runs again. On memory and SQLite.
import { expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { describe } from "vitest";
import { saidForPerson } from "../src/agent/refusal.ts";
import { errorOutput, textOutput, type AgentTool } from "../src/agent/tool.ts";
import { RECORDS, toolRunFixture } from "./support/tool-run.ts";

/** A ledger: `post` loses its answer when told to, `refund` works, `balance` reads. */
const fixture = (
    kind: (typeof RECORDS)[number],
    lookup?: "done" | "not done"
) =>
    Effect.gen(function* () {
        const ran: Array<string> = [];

        const tool = (
            name: string,
            more: Partial<AgentTool> = {}
        ): AgentTool => ({
            name,
            description: name,
            parameters: {},
            readOnlyHint: false,
            run: (args) =>
                Effect.sync(() => {
                    ran.push(name);

                    return args["lose"] === true
                        ? {
                              ...errorOutput("The connection broke."),
                              unknownOutcome: true,
                          }
                        : textOutput(`${name} ok`);
                }),
            ...more,
        });

        const h = yield* toolRunFixture(
            kind,
            [
                tool(
                    "ledger_post",
                    lookup === undefined
                        ? {}
                        : { reconcile: () => Effect.succeed(lookup) }
                ),
                tool("ledger_refund"),
                tool("ledger_balance"),
            ],
            {
                ledger_post: "auto",
                ledger_refund: "auto",
                ledger_balance: "read",
            }
        );

        /** Ask for a call as the agent loop does: the host's permission, then the run when it is allowed. */
        const ask = (id: string, name: string, args = {}) =>
            Effect.gen(function* () {
                const permission = yield* h.permit(id, name, args);

                return permission.allowed
                    ? { ran: true, output: yield* h.call(id, name, args) }
                    : { ran: false, reason: permission.reason };
            });

        const sent = Effect.map(Ref.get(h.harness.sent), (all) =>
            all.map((message) => `${message.purpose}: ${message.text}`)
        );

        return { ...h, ran, ask, sent };
    });

for (const kind of RECORDS)
    describe(`a write whose outcome is unknown is not done a second time, on ${kind}`, () => {
        it.effect(
            "holds back a new call of the same tool, with other arguments too, and runs other tools",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind);

                    yield* h.ask("c1", "ledger_post", { lose: true, n: 1 });
                    expect(yield* h.unchecked).toEqual(["c1"]);

                    // The same write again, as an eager model asks for it: with the same arguments, and reworded.
                    for (const args of [{ lose: true, n: 1 }, { n: 2 }]) {
                        const again = yield* h.ask("c2", "ledger_post", args);

                        expect(again.ran).toBe(false);
                        expect(again.reason).toContain(
                            "Not run: an earlier call of ledger_post on this Ticket (call c1) has an unknown outcome"
                        );
                        expect(saidForPerson(again.reason ?? "")).toBe(
                            "haumea did not call `ledger_post` again: an earlier call of it for this work (call c1) may already have taken effect, and nobody knows yet. Check in the other system whether it happened, then say so on the Ticket: the dashboard's Work page, the Ticket, the call. haumea then goes on."
                        );
                    }

                    // The side effect happened one time. Another write, and a read, are not held back.
                    expect((yield* h.ask("c3", "ledger_refund")).ran).toBe(
                        true
                    );
                    expect((yield* h.ask("c4", "ledger_balance")).ran).toBe(
                        true
                    );
                    expect(h.ran).toEqual([
                        "ledger_post",
                        "ledger_refund",
                        "ledger_balance",
                    ]);
                })
        );

        it.effect(
            "tells the person from the host itself, one time, whatever the agent reports",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind);

                    yield* h.ask("c1", "ledger_post", { lose: true });
                    // The record is made again, as recovery does after a crash: no second message.
                    yield* h.harness.raw.recordUncertain(h.ticket.id, [
                        { callId: "c1", tool: "ledger_post" },
                    ]);

                    expect(yield* h.sent).toEqual([
                        "attention: A call of `ledger_post` may or may not have taken effect: its answer was lost (call c1). haumea does not call `ledger_post` again for this work, and does not report the work as done, until this is settled. Check in the other system whether it happened, then say so on the Ticket: the dashboard's Work page, the Ticket, the call.",
                    ]);
                })
        );

        it.effect(
            "does not let the Ticket report its work as done while the call is unsettled",
            () =>
                Effect.gen(function* () {
                    const h = yield* fixture(kind);

                    yield* h.ask("c1", "ledger_post", { lose: true });

                    expect(
                        yield* h.harness.engine.report(h.ticket.id, {
                            state: "ready",
                            text: "Posted.",
                        })
                    ).toEqual({
                        unsettled: [
                            expect.objectContaining({
                                callId: "c1",
                                tool: "ledger_post",
                            }),
                        ],
                    });

                    const open = yield* h.harness.store.ticket(h.ticket.id);

                    expect(open?.ended).toBeUndefined();
                    expect(open?.reports).toEqual([]);

                    // It can say that it waits for a person. Once the call is settled, the result is taken.
                    expect(
                        yield* h.harness.engine.report(h.ticket.id, {
                            state: "blocked",
                            text: "A person must check the entry.",
                        })
                    ).toBe("recorded");
                    yield* h.harness.raw.checkUncertain(
                        h.ticket.id,
                        "c1",
                        "done"
                    );
                    expect(
                        yield* h.harness.engine.report(h.ticket.id, {
                            state: "ready",
                            text: "Posted.",
                        })
                    ).toBe("recorded");
                })
        );

        for (const found of ["done", "not done", "checked"] as const)
            it.effect(
                `lets the tool run again after a person settled the call (${found}), and tells the agent what they found`,
                () =>
                    Effect.gen(function* () {
                        const h = yield* fixture(kind);

                        yield* h.ask("c1", "ledger_post", { lose: true });
                        expect((yield* h.ask("c2", "ledger_post")).ran).toBe(
                            false
                        );

                        expect(
                            yield* h.harness.raw.checkUncertain(
                                h.ticket.id,
                                "c1",
                                found
                            )
                        ).toBe(true);

                        const stored = yield* h.harness.store.ticket(
                            h.ticket.id
                        );

                        expect(stored?.uncertain?.[0]).toMatchObject(
                            found === "checked"
                                ? { callId: "c1" }
                                : { callId: "c1", outcome: found }
                        );
                        expect(stored?.uncertain?.[0]?.checkedAt).toBeDefined();

                        // The agent reads the person's finding as a note of the Ticket.
                        const note = (stored?.inputs ?? []).at(-1);

                        expect(note?.id).toBe(`note:settled:${h.ticket.id}:c1`);
                        expect(note?.text).toContain(
                            {
                                done: "it took effect. Do not call ledger_post again for the same thing",
                                "not done":
                                    "it did not take effect. Call ledger_post again if you still need it.",
                                checked:
                                    "settled it without saying what they found",
                            }[found]
                        );

                        // The hold is over: the tool is the agent's to call again.
                        expect((yield* h.ask("c3", "ledger_post")).ran).toBe(
                            true
                        );
                    })
            );

        it.effect("lets the tool run again after its own lookup answered", () =>
            Effect.gen(function* () {
                const h = yield* fixture(kind, "not done");

                yield* h.ask("c1", "ledger_post", { lose: true });
                expect((yield* h.ask("c2", "ledger_post")).ran).toBe(false);

                // The next recovery of the Ticket's calls asks the tool, which settles the call.
                yield* h.recover;
                expect(yield* h.unchecked).toEqual([]);
                expect((yield* h.ask("c3", "ledger_post")).ran).toBe(true);
            })
        );
    });
