// Convert test turns to model answers without bypassing the agent's tool loop.
import { Effect } from "effect";
import { LanguageModel, type Prompt, type Response } from "effect/ai";
import type { Trigger } from "../../../core/models/trigger.ts";
import type { TicketScript } from "../ticket.ts";

/** The one allowed person's request. Approval replies use the same identity and conversation. */
export const ticketMessage = (text: string): Trigger => ({
    id: "test-request",
    source: "test",
    threads: ["test:conversation"],
    actor: { source: "test", id: "person", human: true },
    addressed: "mention",
    scope: { row: "test", observed: false },
    text,
    channels: [{ source: "test", address: "conversation" }],
    at: new Date().toISOString(),
});

/** The id the real Engine derives from the initial Trigger. */
export const TICKET_ID = "k-test-request";

/** The name of the host's report tool, as the scripted model calls it. */
const REPORT = "haumea_report";

/**
 * Why the host refused the last thing the script did, when that was a Report: the text the real model would read
 * as the result of its `haumea_report` call, such as a quote that is not in the cited result.
 */
const refusedReport = (prompt: Prompt.Prompt): string | undefined => {
    const last = prompt.content.at(-1);

    if (last?.role !== "tool") return undefined;

    const refused = last.content.findLast(
        (part) =>
            part.type === "tool-result" &&
            part.name === REPORT &&
            part.isFailure
    );

    return refused?.type === "tool-result"
        ? String(refused.result).replace(/^\[call [^\]]*\]\n/, "")
        : undefined;
};

/** What a test reads when its script has no turn left: what is missing, and the host's refusal when there was one. */
const exhausted = (refusal: string | undefined): string =>
    refusal === undefined
        ? "The Ticket model script ended before a final Report or cut point. Add a turn with `report`, or name the cut in `stopAt`."
        : `The Ticket model script ended before a final Report or cut point. The host refused the script's last Report: ${refusal}`;

/** The system prompt of a model request: its system messages, joined. */
const systemOf = (prompt: Prompt.Prompt): string =>
    prompt.content
        .flatMap((message) =>
            message.role === "system" ? [message.content] : []
        )
        .join("\n\n");

/**
 * A finite model script. Exhaustion fails the test instead of inventing a successful answer, and so does a call
 * of a tool that the host does not offer: a real model cannot make one, so a script that does is a mistake.
 * `seen` is told the system prompt of each turn. `owned` are the tools of the test's plugins: a helper agent with
 * narrowed tools may be scripted to call one of them that it is not offered, to show that the host refuses it.
 */
export const ticketModel = (
    script: TicketScript,
    process: number,
    seen: (system: string) => void = () => undefined,
    owned: ReadonlyArray<string> = []
) =>
    Effect.gen(function* () {
        let index = 0;
        let failure: Error | undefined;

        const model = yield* LanguageModel.make({
            generateText: (options) =>
                Effect.suspend(() => {
                    seen(systemOf(options.prompt));

                    const turn = script.turns[index++];

                    if (turn === undefined) {
                        failure = new Error(
                            exhausted(refusedReport(options.prompt))
                        );

                        return Effect.never;
                    }

                    if ("text" in turn)
                        return Effect.succeed<Array<Response.PartEncoded>>([
                            { type: "text", text: turn.text },
                        ]);

                    const calls =
                        "calls" in turn
                            ? turn.calls
                            : [
                                  {
                                      id: `test-report-${process}-${index}`,
                                      tool: "haumea_report",
                                      args: turn.report,
                                  },
                              ];

                    const offered = options.tools.map((tool) => tool.name);

                    const unknown = calls.find(
                        (call) =>
                            !offered.includes(call.tool) &&
                            !owned.includes(call.tool)
                    );

                    if (unknown !== undefined) {
                        failure = new Error(
                            `The script calls the tool ${unknown.tool}, which no plugin of this test has. The tools here: ${owned.join(", ") || "none"}. Give the plugin that owns it in \`plugins\`, or a stand-in: tools: [{ name: "${unknown.tool}" }].`
                        );

                        return Effect.never;
                    }

                    const parts: Array<Response.PartEncoded> = calls.map(
                        (call) => ({
                            type: "tool-call",
                            id: call.id,
                            name: call.tool,
                            params: call.args,
                            providerExecuted: false,
                        })
                    );

                    return Effect.succeed(parts);
                }),
            streamText: () => {
                throw new Error(
                    "The Ticket harness does not stream model answers."
                );
            },
        });

        return { model, failure: () => failure };
    });
