// A model that answers in pieces and calls no model API.
// `generate` answers a Stream, and a person who watches the Ticket reads each piece as it comes.
import type { Api } from "@haumea/core/plugin";
import { Stream } from "effect";

export default function echoModel(haumea: Api) {
    return haumea.plugin({
        name: "echo-model",
        models: [
            haumea.model({
                name: "echo",
                generate: (request) => {
                    const last = request.messages.at(-1);

                    // A tool has run: say what it answered.
                    if (last?.role === "tool")
                        return Stream.make({
                            text: last.results
                                .map((result) => result.text)
                                .join("\n"),
                        });

                    const text = last?.role === "user" ? last.text : "";

                    // Each word is one piece of text. The last piece carries the usage.
                    return Stream.fromIterable(
                        `You said: ${text}`.split(/(?<= )/)
                    ).pipe(
                        Stream.map((piece) => ({ text: piece })),
                        Stream.concat(
                            Stream.make({
                                usage: {
                                    inputTokens: Math.ceil(text.length / 4),
                                    outputTokens: Math.ceil(
                                        (text.length + 10) / 4
                                    ),
                                },
                            })
                        )
                    );
                },
            }),
        ],
    });
}
