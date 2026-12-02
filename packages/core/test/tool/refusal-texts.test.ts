// A refused tool call has two texts: the agent reads what to do next, and a person reads what happened and the
// command or the page that changes it. The person's sentence is the marked last line of the call's result, so it
// is stored with the result and a page or a terminal can show it in place of the agent's words.
import { expect, it } from "@effect/vitest";
import { Effect, Ref } from "effect";
import { describe } from "vitest";
import {
    FOR_PERSON,
    refusalText,
    saidForPerson,
} from "../../src/agent/refusal.ts";
import type { PolicyConfig } from "../../src/core/policy/config.ts";
import { Assessment } from "../../src/core/ports.ts";
import { boundGuard } from "../../src/executor/guard.ts";
import { engineHarness } from "../support/harness.ts";

const policy: PolicyConfig = {
    mode: "auto",
    rules: [],
    sources: {
        teams: { allowed: [{ id: "alice" }], bots: [], admission: {} },
    },
    tools: [{ tool: "builds_drop", tier: "deny" }],
};

const guarded = Effect.gen(function* () {
    const h = yield* engineHarness(
        policy,
        Assessment.Accept({
            title: "Builds",
            scope: "Look at the builds",
            rules: [],
            acknowledgement: "",
            reason: "asked",
        })
    );

    yield* h.engine.receive({
        id: "builds",
        source: "teams",
        threads: ["teams:c1"],
        actor: { source: "teams", id: "alice", human: true },
        addressed: "mention",
        scope: { row: "ops", observed: false },
        text: "Look at the builds",
        channels: [{ source: "teams", address: "c1" }],
        at: "2026-12-01T00:00:00Z",
    });

    const ticket = yield* h.store.ticket("k-builds");

    if (ticket === undefined) throw new Error("Ticket missing");

    const guard = boundGuard(h.context);

    return {
        h,
        ask: (tool: string) =>
            guard.authorize({ ticket, callId: "c1", tool, args: {} }),
    };
});

describe("a call the guard refuses", () => {
    it.effect(
        "tells the agent to report blocked, and a person the command that adds the tool rule",
        () =>
            Effect.gen(function* () {
                const { ask } = yield* guarded;
                const refused = yield* ask("builds_exit");

                const said =
                    "haumea may not call `builds_exit`: no tool rule covers it. Add one: haumea policy tool builds_exit <tier>, or the dashboard's Policy › Tool permissions.";

                expect(refused).toMatchObject({
                    allowed: false,
                    tier: "deny",
                    said,
                });
                // The agent's words come first, and name no command: an agent cannot change the Policy.
                expect(refused.reason.split("\n")[0]).toBe(
                    "No tool rule of the Policy names builds_exit with these arguments, so the call does not run. Only a person can add a rule: report blocked, say which tool you need, and give the person the sentence below."
                );
                // The result of the call holds the person's sentence, for whatever shows the call later.
                expect(saidForPerson(refused.reason)).toBe(said);
            })
    );

    it.effect(
        "names the rule's place for a call the Policy denies, and for a Ticket whose Mandate ended",
        () =>
            Effect.gen(function* () {
                const { h, ask } = yield* guarded;

                expect((yield* ask("builds_drop")).said).toBe(
                    "haumea may not call `builds_drop`: a tool rule of the Policy denies it. To allow it: haumea policy tool builds_drop <tier>, or the dashboard's Policy › Tool permissions."
                );

                yield* Ref.set(h.policy, {
                    ...policy,
                    sources: {
                        teams: { allowed: [], bots: [], admission: {} },
                    },
                });

                const ended = yield* ask("builds_drop");

                expect(ended.reason).toContain("Report blocked and say so.");
                expect(ended.said).toBe(
                    "haumea stopped acting for this work: the Policy no longer allows the person or the rule it works for. `haumea policy` shows who and what is allowed, and so does the dashboard's Policy."
                );
            })
    );
});

describe("the two texts of a refusal", () => {
    it("keeps a refusal with one text as it is, and reads no sentence out of an ordinary result", () => {
        expect(refusalText({ reason: "A person denied the call." })).toBe(
            "A person denied the call."
        );
        expect(saidForPerson("A person denied the call.")).toBeUndefined();
        expect(saidForPerson(`ok\n${FOR_PERSON}  `)).toBeUndefined();
        expect(
            saidForPerson(
                refusalText({ reason: "Do this.", said: "Read this." })
            )
        ).toBe("Read this.");
    });
});
