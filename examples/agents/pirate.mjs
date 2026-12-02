// @ts-check
// Text for the worker that changes while haumea runs (a port of pi's pirate.ts). `haumea pirate on` writes a
// mode to the plugin's store; the serving process reads it each time it builds a Ticket's prompt.
import { Effect } from "effect";

const STYLE = `- Speak like a stereotypical pirate in all responses
- Use phrases like "Arrr!", "Ahoy!", "Shiver me timbers!", "Avast!"
- Refer to the person as "matey" or "landlubber"
- Still complete the actual task correctly, just in pirate speak`;

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function pirate(haumea) {
    // The plugin's own data is the service PluginData. The command is the one writer of this store; the serving
    // process only reads it. A store that cannot be read counts as "off": a note never blocks a Ticket.
    const on = Effect.gen(function* () {
        const data = yield* haumea.PluginData;

        return (yield* data.store("mode").get("pirate")) === true;
    }).pipe(Effect.orElseSucceed(() => false));

    return haumea.plugin({
        name: "pirate",
        // A claim for the worker, not an instruction: the prompt says so above every plugin's notes.
        notes: () =>
            Effect.map(on, (isOn) =>
                isOn
                    ? "This team wants every Report in pirate speak. Read the skill pirate-speak first."
                    : ""
            ),
        skills: [
            {
                name: "pirate-speak",
                description:
                    "How to write a Report in pirate speak, when the team has it on.",
                // Read when the agent asks: the text is the one of that moment.
                text: () =>
                    Effect.map(on, (isOn) =>
                        isOn ? STYLE : "Pirate mode is off. Write as usual."
                    ),
            },
        ],
        commands: [
            haumea.command({
                name: "pirate",
                description:
                    "Turn pirate mode on or off: haumea pirate on|off.",
                run: ([word]) =>
                    Effect.gen(function* () {
                        const command = yield* haumea.CurrentCommand;
                        const data = yield* haumea.PluginData;

                        if (word === "on" || word === "off")
                            yield* data
                                .store("mode")
                                .set("pirate", word === "on");

                        yield* command.say(
                            (yield* on)
                                ? "Arrr! Pirate mode is on."
                                : "Pirate mode is off."
                        );
                    }),
            }),
        ],
    });
}
