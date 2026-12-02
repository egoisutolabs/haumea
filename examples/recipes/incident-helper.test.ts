// The incident helper with a fake client Layer and the test's clock: typed errors by tag, a retry without a real
// wait, the hook, the panel, and the real client's Layer over a fake HTTP client.
import { it } from "@effect/vitest";
import {
    callTool,
    fakeHttp,
    guardToolCall,
    loadPlugin,
    passingTime,
    renderPanel,
    runTool,
    startPlugin,
} from "@haumea/core/testing";
import { Effect, Layer } from "effect";
import { expect } from "vitest";
import {
    IncidentApiDown,
    IncidentClient,
    type Incident,
    IncidentNotFound,
    WriteUnclear,
} from "./incident-helper.ts";

const file = new URL("./incident-helper.ts", import.meta.url);

const load = loadPlugin(file, {
    settings: {
        "incident-helper": {
            url: "https://incidents.example",
            token: "tok-INCIDENT-7",
        },
    },
    secrets: { INCIDENT_TOKEN: "tok-INCIDENT-7" },
});

const checkout = {
    id: "INC-1",
    title: "Checkout is failing",
    severity: "sev2",
    state: "open",
} as const;

/** A fake incident system: it is down for the first `downFor` reads, and keeps one incident for each key. */
const fakeClient = (downFor = 0) => {
    const calls: Array<string> = [];
    const byKey = new Map<string, Incident>();
    let reads = 0;

    const layer = Layer.succeed(IncidentClient, {
        get: (id) =>
            Effect.suspend(
                (): Effect.Effect<
                    Incident,
                    IncidentApiDown | IncidentNotFound
                > => {
                    calls.push(`get ${id}`);

                    if (reads++ < downFor)
                        return Effect.fail(
                            new IncidentApiDown({
                                message: "The incident system did not answer.",
                            })
                        );

                    return id === checkout.id
                        ? Effect.succeed(checkout)
                        : Effect.fail(
                              new IncidentNotFound({
                                  message: `No incident ${id}.`,
                              })
                          );
                }
            ),
        opened: (key) => Effect.sync(() => byKey.get(key)),
        open: (key, fields) =>
            Effect.suspend((): Effect.Effect<Incident, WriteUnclear> => {
                calls.push(`open ${key}`);

                if (fields.title === "lost")
                    return Effect.fail(
                        new WriteUnclear({
                            message:
                                "The incident system did not confirm the new incident.",
                        })
                    );

                byKey.set(key, checkout);

                return Effect.succeed(checkout);
            }),
        note: (id, key) =>
            id === "INC-404"
                ? Effect.fail(
                      new IncidentNotFound({ message: `No incident ${id}.` })
                  )
                : Effect.sync(() => void calls.push(`note ${id} ${key}`)),
    });

    return { calls, layer };
};

it.effect(
    "reads an incident, and answers the typed error of one that does not exist",
    () =>
        Effect.gen(function* () {
            const client = fakeClient();
            const plugin = yield* load;

            yield* startPlugin(plugin, { layer: client.layer });

            expect(
                yield* callTool(plugin, "incident_status", {
                    id: "INC-1",
                })
            ).toMatchObject({
                isError: false,
                text: "INC-1 [sev2, open] Checkout is failing",
                data: checkout,
            });

            const failure = yield* runTool(plugin, "incident_status", {
                id: "INC-9",
            }).pipe(Effect.flip);

            expect(failure).toBeInstanceOf(IncidentNotFound);
            // A final failure is not tried again.
            expect(client.calls).toEqual(["get INC-1", "get INC-9"]);
        })
);

it.effect(
    "tries a read again one and two seconds later, on the test's clock",
    () =>
        Effect.gen(function* () {
            const client = fakeClient(2);
            const plugin = yield* load;

            yield* startPlugin(plugin, { layer: client.layer });

            const call = yield* Effect.forkChild(
                callTool(plugin, "incident_status", { id: "INC-1" })
            );

            // Three seconds pass on the test's clock, and none on the wall.
            expect((yield* passingTime(call, "1 second")).isError).toBe(false);
            expect(client.calls).toHaveLength(3);
        })
);

it.effect(
    "opens an incident once for one call, records it for the panel, and reconciles by the key",
    () =>
        Effect.gen(function* () {
            const client = fakeClient();
            const plugin = yield* load;

            yield* startPlugin(plugin, { layer: client.layer });

            const fields = { title: "Checkout is failing", severity: "sev2" };

            expect(
                (yield* callTool(plugin, "incident_open", fields, "c1")).text
            ).toBe("Opened INC-1 [sev2, open] Checkout is failing");

            const open = plugin.tools.find(
                (tool) => tool.name === "incident_open"
            );

            expect(
                yield* open?.reconcile?.(fields, { id: "c1" }) ?? Effect.void
            ).toBe("done");
            expect(
                yield* open?.reconcile?.(fields, { id: "c2" }) ?? Effect.void
            ).toBe("not done");
            expect(yield* renderPanel(plugin, "incidents")).toEqual([
                {
                    kind: "table",
                    columns: ["Incident", "Title"],
                    rows: [["INC-1", "Checkout is failing"]],
                },
            ]);

            // A write whose answer was lost is an unknown outcome: the tool lists no tag for it.
            expect(
                yield* callTool(plugin, "incident_open", {
                    title: "lost",
                    severity: "sev3",
                })
            ).toMatchObject({
                isError: true,
                unknownOutcome: true,
                data: { error: { tag: "WriteUnclear" } },
            });

            expect(
                (yield* callTool(
                    plugin,
                    "incident_note",
                    { id: "INC-1", text: "Rolled back." },
                    "c3"
                )).text
            ).toBe("Noted on INC-1.");
            expect(client.calls.at(-1)).toBe("note INC-1 c3");

            // The one failure of a write that the tool lists in `changedNothing`: nothing for a person to check.
            const refused = yield* callTool(plugin, "incident_note", {
                id: "INC-404",
                text: "Rolled back.",
            });

            expect(refused).toMatchObject({
                isError: true,
                text: "No incident INC-404.",
            });
            expect(refused.unknownOutcome).toBeUndefined();
        })
);

it.effect(
    "asks a person before a sev1 is opened, and lets a sev2 run under the Policy",
    () =>
        Effect.gen(function* () {
            const client = fakeClient();
            const plugin = yield* load;

            yield* startPlugin(plugin, { layer: client.layer });

            const policy = {
                tools: [{ tool: "incident_*", tier: "auto" }],
            } as const;

            expect(
                yield* guardToolCall(plugin, {
                    policy,
                    tool: "incident_open",
                    args: { title: "Payments are down", severity: "sev1" },
                })
            ).toEqual({
                tier: "confirm",
                confirm: "incident-helper: Open a sev1: Payments are down",
            });
            expect(client.calls).toEqual([]);

            const allowed = yield* guardToolCall(plugin, {
                policy,
                tool: "incident_open",
                args: { title: "Checkout is failing", severity: "sev2" },
            });

            expect(allowed.output?.isError).toBe(false);
        })
);

it.effect(
    "builds the real client over the host's HTTP client, with the token of the settings",
    () => {
        const http = fakeHttp((request) =>
            request.url.endsWith("/INC-1")
                ? Response.json(checkout)
                : new Response(null, { status: 404 })
        );

        return Effect.gen(function* () {
            const plugin = yield* load;

            yield* startPlugin(plugin);

            expect(
                (yield* callTool(plugin, "incident_status", {
                    id: "INC-1",
                })).text
            ).toBe("INC-1 [sev2, open] Checkout is failing");
            expect(http.seen[0]?.headers["authorization"]).toBe(
                "Bearer tok-INCIDENT-7"
            );
            expect(
                yield* callTool(plugin, "incident_status", {
                    id: "INC-2",
                })
            ).toMatchObject({ isError: true, text: "No incident INC-2." });
        }).pipe(Effect.provide(http.layer));
    }
);
