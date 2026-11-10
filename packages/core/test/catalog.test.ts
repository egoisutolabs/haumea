// Tests of the service catalog: the config decodes it, the prompt lists it, and the agent is told to read the code.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Queue, Ref } from "effect";
import { catalogText, Services } from "../src/app/catalog.ts";
import { decodeConfig } from "../src/app/config.ts";
import type { PolicyConfig } from "../src/core/policy/config.ts";
import { agentHarness } from "./support/agent.ts";

const service = {
    name: "checkout",
    description: "The checkout API.",
    repo: "acme/checkout",
    datadogService: "checkout",
    jenkinsJobs: ["checkout-staging"],
    owners: ["alice"],
    channel: "ops",
};

describe("the service catalog", () => {
    it.effect("decodes from the config and renders one line per service", () =>
        Effect.gen(function* () {
            const config = yield* decodeConfig(
                JSON.stringify({
                    models: {
                        url: "u",
                        apiKey: "k",
                        worker: "w",
                        assessor: "a",
                    },
                    sources: {},
                    policy: {
                        mode: "observe",
                        rules: [],
                        sources: {},
                        tools: [],
                    },
                    services: [service, { name: "web" }],
                }),
                {}
            ).pipe(Effect.orDie);

            expect(config.services?.length).toBe(2);
            expect(catalogText(config.services ?? [])).toBe(
                "- checkout: The checkout API. (code: github acme/checkout; datadog service: checkout; jenkins jobs: checkout-staging; owners: alice; channel: ops)\n- web"
            );
        })
    );

    it.live(
        "puts the catalog and the code-reading rule in the worker's prompt",
        () =>
            Effect.gen(function* () {
                const policy: PolicyConfig = {
                    mode: "observe",
                    rules: [],
                    sources: {
                        teams: {
                            allowed: [{ id: "alice" }],
                            bots: [],
                            admission: {},
                        },
                    },
                    tools: [],
                };

                const { executor, prompts, reports } = yield* agentHarness(
                    [[]],
                    {
                        policy,
                        tools: [],
                        services: Layer.succeed(Services, { all: [service] }),
                    }
                );

                yield* executor.start(
                    {
                        id: "k-1",
                        title: "Checkout 500s",
                        mandate: {
                            policyVersion: "p1",
                            strength: "explicit",
                            actor: {
                                source: "teams",
                                id: "alice",
                                human: true,
                            },
                            basis: {
                                via: "addressed",
                                source: "teams",
                                row: "ops",
                            },
                            rules: [],
                            scope: "Find the cause",
                        },
                        originTriggerId: "t1",
                        threads: ["teams:c1"],
                        channels: [{ source: "teams", address: "c1" }],
                        reports: [],
                    },
                    [
                        {
                            id: "t1",
                            text: "why does checkout return 500?",
                            from: "alice",
                            human: true,
                        },
                    ]
                );

                yield* Queue.take(reports);

                const system = JSON.stringify((yield* Ref.get(prompts))[0]);

                expect(system).toContain("Services the team maintains");
                expect(system).toContain("code: github acme/checkout");
                expect(system).toContain(
                    "read the code before you answer, and cite the file and the lines"
                );
            })
    );
});
