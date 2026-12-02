// @ts-check
// Add a small command that prints through the command line's context.
import { Effect } from "effect";

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function hello(haumea) {
    return haumea.plugin({
        name: "hello",
        commands: [
            haumea.command({
                name: "hello",
                description: "Greet a person: haumea hello Alice.",
                // The command line passes the words after the command, without parsing them. What it gives
                // besides is the service CurrentCommand, and its `say` is an Effect.
                run: (words) =>
                    Effect.flatMap(haumea.CurrentCommand, (command) =>
                        command.say(`Hello, ${words.join(" ") || "team"}!`)
                    ),
            }),
        ],
    });
}
