// `haumea doctor` says what an operator cannot see at the command line otherwise: a message that did not go out,
// with its cause and where to act, and the route a Source really receives on.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateFile } from "@haumea/core/app/home.ts";
import { Receipts } from "@haumea/core/core/outbox.ts";
import { sqliteAt } from "@haumea/core/store/sqlite/live.ts";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { started } from "./home.ts";

it("says how many messages did not go out, with the cause and the place to act, and nothing while all went out", async () => {
    const at = await started();

    await at.run("doctor", "--offline");
    expect(at.said()).not.toContain("did not go out");
    expect(at.said()).toContain(
        "Ready as far as checked without the network: haumea serve"
    );

    // A reply that the Source refused, as a serving haumea leaves it in the state.
    await Effect.runPromise(
        Effect.gen(function* () {
            const receipts = yield* Receipts;

            yield* receipts.put({
                id: "k-1:report1:0",
                channel: { source: "incidents", address: "INC-7" },
                text: "The answer",
                purpose: "result",
                ticketId: "k-1",
            });
            yield* receipts.failed(
                "k-1:report1:0",
                "Beacon has no incident INC-7 (404)."
            );
            yield* receipts.settle(
                "k-1:report1:0",
                "parked",
                "Beacon has no incident INC-7 (404)."
            );
        }).pipe(Effect.provide(sqliteAt(stateFile(at.file, undefined))))
    );

    at.clear();
    expect(await at.run("doctor", "--offline")).toBe(0);
    expect(at.said()).toContain(
        "! 1 message did not go out: 1 parked (the Source refused, and haumea does not try again by itself). The oldest is for incidents: Beacon has no incident INC-7 (404). The dashboard's Recovery page lists each with its cause and a Retry; a restart of haumea also tries a parked message again."
    );
    expect(at.said()).toContain(
        "haumea serve. 1 message did not go out: see the line marked ! above."
    );
}, 60_000);

it("prints the route a Source receives on, also when its kind names another than the default", async () => {
    const at = await started();

    mkdirSync(join(at.directory, "plugins"), { recursive: true });
    writeFileSync(
        join(at.directory, "plugins", "beacon.mjs"),
        `export default (h) => h.source({
            kind: "beacon", description: "Incidents", settings: h.anySettings,
            secret: (s) => s.secret, receive: () => h.Effect.sync(() => ({ thread: "INC-1", text: "An incident" })),
            route: { path: "/beacon/<id>/events" },
            setup: (prefix) => ({
                settings: { secret: "env:" + prefix + "_SECRET" },
                policy: { allowed: [], bots: [], admission: {} },
                people: false, next: "Point Beacon at <route>.",
            }),
        });`
    );
    await at.run("source", "add", "beacon", "incidents");
    await at.run("secret", "set", "INCIDENTS_SECRET");
    at.clear();
    await at.run("doctor", "--offline");

    expect(at.said()).toMatch(
        /✓ Source incidents \(beacon\), route \/beacon\/incidents\/events\n/
    );
    expect(at.said()).not.toContain("unless its settings say another");
}, 60_000);
