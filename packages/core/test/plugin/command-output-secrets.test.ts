// Owns the command output boundary before a host terminal receives text.
import { Effect } from "effect";
import { expect, it } from "vitest";
import { API } from "../../src/plugins/api.ts";
import { configured } from "../support/plugin/redact.ts";

const secret = "abc12";
const mark = "[redacted:env:PRIVATE_ENDPOINT]";

it("redacts command output before context.say reaches the terminal", async () => {
    const [plugin] = await configured(
        (h) =>
            h.plugin({
                commands: [
                    h.command({
                        name: "show",
                        description: "Show",
                        run: () =>
                            Effect.flatMap(API.CurrentCommand, (command) =>
                                command.say(secret)
                            ),
                    }),
                ],
            }),
        secret
    );

    const lines: string[] = [];
    await Effect.runPromise(
        plugin!.commands[0]!.run([], {
            say: (text) => {
                lines.push(text);
            },
            env: {},
            secrets: {},
            cwd: ".",
            config: "setup.json",
            settings: () => undefined,
        })
    );
    expect(lines).toEqual([mark]);
});
