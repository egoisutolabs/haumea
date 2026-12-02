// Tests of outreach (`haumea_reach_out`): an agent asks people outside its Ticket's conversation for help. The config
// names the destinations; the Policy's tool rule for `outreach:<id>` decides whether a message goes, and the host
// limits how often.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Queue, Ref, type Schema } from "effect";
import type { Response } from "effect/ai";
import { TestClock } from "effect/testing";
import { Journal, MemoryJournal } from "../src/agent/journal.ts";
import type { Destination } from "../src/core/models/destination.ts";
import type { Ticket } from "../src/core/models/ticket.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import {
    limitProblem,
    OUTREACH_PER_DESTINATION_HOUR,
} from "../src/executor/outreach-rules.ts";
import { agentHarness } from "./support/agent.ts";

const devops: Destination = {
    id: "devops",
    description: "The DevOps team: infrastructure, pipelines and access.",
    channel: { source: "teams", address: "devops-channel" },
};

const owners: Destination = {
    id: "checkout-owners",
    description: "The owners of the checkout service.",
    channel: { source: "teams", address: "checkout-chat" },
    thread: "teams:checkout-chat",
};

const policy = (tier: "auto" | "confirm" | undefined): PolicyConfig => ({
    mode: "auto",
    rules: [
        {
            id: "r1",
            name: "Events",
            enabled: true,
            instruction: "Look into it.",
        },
    ],
    sources: { teams: { allowed: [{ id: "alice" }], bots: [], admission: {} } },
    tools:
        tier === undefined
            ? []
            : [
                  { tool: "outreach:devops", tier },
                  { tool: "outreach:checkout-owners", tier },
              ],
});

const ticket = (strength: "explicit" | "inferred"): Ticket => ({
    id: "k-1",
    title: "Checkout pods restart every 5 minutes",
    mandate: {
        policyVersion: "p1",
        strength,
        actor:
            strength === "explicit"
                ? { source: "teams", id: "alice", human: true, name: "Alice" }
                : { source: "alerts", id: "", human: false },
        // Both Mandates hold under the Policy: Alice is listed, and the event matched the rule `r1`.
        basis: {
            via: strength === "explicit" ? "addressed" : "followup",
            source: "teams",
            row: "ops",
        },
        rules: strength === "explicit" ? [] : ["r1"],
        scope: "Find why the checkout pods restart",
    },
    originTriggerId: "t1",
    threads: ["teams:c1"],
    channels: [{ source: "teams", address: "c1" }],
    reports: [],
});

const input = {
    id: "t1",
    text: "pods keep restarting",
    from: "alice",
    human: true,
};

const call = (
    id: string,
    name: string,
    params: Record<string, Schema.Json>
): Response.PartEncoded => ({
    type: "tool-call",
    id,
    name,
    params,
    providerExecuted: false,
});

const reach = (
    id: string,
    destination: string,
    text = "The node pool is out of memory. Can you raise its limit?"
) => call(id, "haumea_reach_out", { destination, text });

const done = (id: string) =>
    call(id, "haumea_report", {
        state: "blocked",
        text: "I asked DevOps to raise the memory limit of the node pool.",
    });

const run = (
    tier: "auto" | "confirm" | undefined,
    turns: ReadonlyArray<ReadonlyArray<Response.PartEncoded>>,
    strength: "explicit" | "inferred" = "explicit"
) =>
    Effect.gen(function* () {
        const harness = yield* agentHarness(turns, {
            policy: policy(tier),
            tools: [],
            destinations: [devops, owners],
        });

        yield* harness.executor.start(ticket(strength), [input]);

        return harness;
    });

const toolTexts = (prompts: ReadonlyArray<unknown>) => JSON.stringify(prompts);

describe("outreach", () => {
    it.live(
        "sends the agent's words to the destination under an auto rule, framed by the host, and says what comes back",
        () =>
            Effect.gen(function* () {
                const { reports, sent, prompts, journal, requests } =
                    yield* run("auto", [
                        [reach("c1", "devops")],
                        [
                            reach(
                                "c2",
                                "checkout-owners",
                                "Is the 14:02 deploy safe to roll back?"
                            ),
                        ],
                        [done("c3")],
                    ]);

                yield* Queue.take(reports);

                const out = yield* Ref.get(sent);

                expect(out.map((message) => message.channel.address)).toEqual([
                    "devops-channel",
                    "checkout-chat",
                ]);
                // The people there read who writes, about what, for whom, and the agent's own words.
                expect(out[0]).toMatchObject({
                    id: "k-1:outreach:c1",
                    purpose: "attention",
                    ticketId: "k-1",
                    text: "**haumea** asks for help with: *Checkout pods restart every 5 minutes*\n\nThe node pool is out of memory. Can you raise its limit?\n\n_Asked by Alice. Ticket k-1._",
                });

                // The call is recorded under the destination's own name, as any tool call of the Ticket.
                expect(yield* journal.intent("k-1", "c1")).toMatchObject({
                    tool: "outreach:devops",
                    replay: "unsafe",
                });

                const seen = toolTexts(yield* Ref.get(prompts));

                expect(seen).toContain(
                    "Sent to devops. You will not see answers that people write there"
                );
                // A destination with a Thread: the Ticket follows it, so the answers reach the agent.
                expect(seen).toContain(
                    "Sent to checkout-owners. What people write there now reaches you as context."
                );
                expect(yield* Queue.takeAll(requests)).toContainEqual({
                    method: "follow",
                    args: ["k-1", "teams:checkout-chat"],
                });
                // The agent is told whom it can reach.
                expect(seen).toContain(
                    "- devops: The DevOps team: infrastructure, pipelines and access."
                );
            })
    );

    it.live(
        "sends nothing without a tool rule, to a name that is no destination, or with no text",
        () =>
            Effect.gen(function* () {
                const { reports, sent, prompts } = yield* run(undefined, [
                    [reach("c1", "devops")],
                    [reach("c2", "ceo")],
                    [reach("c3", "devops", "   ")],
                    [done("c4")],
                ]);

                yield* Queue.take(reports);

                const seen = toolTexts(yield* Ref.get(prompts));

                expect(yield* Ref.get(sent)).toEqual([]);
                expect(seen).toContain(
                    "Not sent: No tool rule of the Policy names outreach:devops"
                );
                expect(seen).toContain('No destination is named \\"ceo\\"');
                expect(seen).toContain("The text has 1 to 2000 characters.");
            })
    );

    it.live(
        "asks a person first under a confirm rule, and always for a Ticket that nobody asked for",
        () =>
            Effect.gen(function* () {
                const asked = yield* run("confirm", [[reach("c1", "devops")]]);

                const pending = yield* asked.approvals.pending.pipe(
                    Effect.repeat({ until: (all) => all.length > 0 }),
                    Effect.timeout("5 seconds")
                );

                expect(pending[0]?.tool).toBe("outreach:devops");
                // The card goes to the Ticket's own conversation, and nothing to the destination yet.
                expect(
                    (yield* Ref.get(asked.sent)).map(
                        (message) => message.purpose
                    )
                ).toEqual(["approval"]);

                // An event opened this Ticket: `auto` is a question for it, as for every write.
                const inferred = yield* run(
                    "auto",
                    [[reach("c1", "devops")]],
                    "inferred"
                );

                const waiting = yield* inferred.approvals.pending.pipe(
                    Effect.repeat({ until: (all) => all.length > 0 }),
                    Effect.timeout("5 seconds")
                );

                expect(waiting[0]?.tool).toBe("outreach:devops");
                expect(
                    (yield* Ref.get(inferred.sent)).filter(
                        (message) => message.purpose === "attention"
                    )
                ).toEqual([]);
            })
    );

    it.effect(
        "limits how often a Ticket writes, and how much one destination gets from all Tickets",
        () =>
            Effect.gen(function* () {
                const journal = yield* Journal;
                const hour = 60 * 60 * 1000;
                const start = 100 * hour;

                yield* TestClock.setTime(start);

                const sentBy = (
                    ticketId: string,
                    n: number,
                    at: number,
                    to = "devops"
                ) =>
                    journal.begin({
                        id: `${ticketId}-${n}`,
                        ticketId,
                        tool: `outreach:${to}`,
                        args: {},
                        replay: "unsafe",
                        at,
                    });

                const mine = ticket("explicit");
                const all = [devops, owners];
                const problem = limitProblem(journal, mine, devops, all);

                expect(yield* problem).toBeUndefined();

                // Not twice within the hour; after it, again.
                yield* sentBy("k-1", 1, start);
                expect(yield* problem).toContain("less than an hour ago");
                yield* TestClock.setTime(start + hour);
                expect(yield* problem).toBeUndefined();

                // Three in all for one Ticket, to whichever destinations and however long it waits.
                yield* sentBy("k-1", 2, start + hour);
                yield* sentBy("k-1", 3, start + 2 * hour, "checkout-owners");
                yield* TestClock.setTime(start + 9 * hour);
                expect(yield* problem).toContain(
                    "already wrote to destinations 3 times"
                );
                expect(
                    yield* limitProblem(journal, mine, owners, all)
                ).toContain("already wrote to destinations 3 times");

                // An alert storm: six Tickets wrote within the hour, so the seventh does not.
                for (let n = 0; n < OUTREACH_PER_DESTINATION_HOUR; n++)
                    yield* sentBy(`k-storm-${n}`, 1, start + 9 * hour);

                const other = { ...mine, id: "k-9" };

                expect(
                    yield* limitProblem(journal, other, devops, all)
                ).toContain("got 6 messages from haumea in the last hour");
                yield* TestClock.setTime(start + 11 * hour);
                expect(
                    yield* limitProblem(journal, other, devops, all)
                ).toBeUndefined();
            }).pipe(Effect.provide(MemoryJournal))
    );
});
