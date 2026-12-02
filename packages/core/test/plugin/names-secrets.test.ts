// Owns the rule that names a host prints and a tool's argument schema hold no env secret.
import { Effect, Schema } from "effect";
import { expect, it } from "vitest";
import { pluginView } from "../../src/admin/plugins.ts";
import { API } from "../../src/plugins/api.ts";
import { partsLine } from "../../src/plugins/loaded.ts";
import { loadRota } from "../support/plugin/config.ts";

const secret = "abcd12";

const named = () =>
    loadRota(
        ({ token = "" }) => ({
            tools: [
                API.tool({
                    name: token,
                    description: "Read",
                    parameters: Schema.Struct({
                        region: Schema.Literals([token, "eu"]),
                        note: Schema.String.annotate({
                            description: `use ${token}`,
                        }),
                    }),
                    run: () => Effect.succeed("ok"),
                }),
            ],
            commands: [
                API.command({
                    name: token,
                    description: "Run",
                    run: () => Effect.void,
                }),
            ],
            sources: [
                API.source({
                    kind: token,
                    description: "A kind",
                    settings: API.anySettings,
                    send: () => Effect.void,
                }),
            ],
            panels: [
                {
                    id: `queue-${token}`,
                    title: "Queue",
                    render: () => Effect.succeed([{ kind: "text", text: "x" }]),
                },
            ],
        }),
        secret
    );

it("prints the parts of a plugin without an env secret that is in a name", async () => {
    const [plugin] = await named();
    const line = partsLine(plugin!);

    expect(line).not.toContain(secret);
    expect(line).toContain("tools [redacted:env:TOKEN]");
    expect(line).toContain("commands [redacted:env:TOKEN]");
    expect(line).toContain("Source kinds [redacted:env:TOKEN]");
    expect(line).toContain("panels queue-[redacted:env:TOKEN]");
});

it("shows the dashboard the names of a plugin's parts without an env secret", async () => {
    const [plugin] = await named();
    const view = await Effect.runPromise(pluginView(plugin!));

    expect(JSON.stringify(view)).not.toContain(secret);
    expect(view.tools).toEqual(["[redacted:env:TOKEN]"]);
    expect(view.sources).toEqual(["[redacted:env:TOKEN]"]);
    expect(view.commands).toEqual(["[redacted:env:TOKEN]"]);
});

it("sends the model a tool's argument schema without an env secret in a description or a choice", async () => {
    const [plugin] = await named();
    const parameters = JSON.stringify(plugin!.tools[0]!.parameters);

    expect(parameters).not.toContain(secret);
    expect(parameters).toContain("use [redacted:env:TOKEN]");
    expect(parameters).toContain('"eu"');
    expect(parameters).toContain('"region"');
});
