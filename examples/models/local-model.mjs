// A model that answers from a rule table and calls no network: for a drill, a demo or an air-gapped test setup.
// It works in both roles. As the assessor it accepts every message, under the work rules the card offers; as the
// worker it reports the rule's answer.
import { Effect } from "effect";

/** @typedef {import("@haumea/core/plugin").ModelRequest} ModelRequest */
/** @typedef {import("@haumea/core/plugin").ModelResponse} ModelResponse */

// The first rule whose pattern matches the last message answers. Put the narrow rules first.
/** @type {ReadonlyArray<readonly [RegExp, string]>} */
const RULES = [
    [
        /disk.*full|no space left/i,
        "Check the largest directories first. Delete nothing without an Approval.",
    ],
    [
        /restart|reboot/i,
        "A restart is a write. Ask the on-call person before it.",
    ],
    [/\?\s*$/, "I am a rule table and cannot answer questions. Ask a person."],
];

const FALLBACK = "No rule matches this message. A person must look at it.";

/**
 * The words a person wrote. The host marks each of their lines with `> `, under a header of its own; a text
 * without such lines is taken whole.
 * @param {string} text One message as the host gives it to a model.
 */
const written = (text) => {
    const lines = text.split("\n").filter((line) => line.startsWith(">"));

    return lines.length === 0
        ? text
        : lines.map((line) => line.replace(/^> ?/, "")).join("\n");
};

/** @param {string} text What a person wrote. */
const advice = (text) =>
    RULES.find(([pattern]) => pattern.test(text))?.[1] ?? FALLBACK;

/**
 * The ids of the work rules a card offers. The host lists them under `Enabled rules:`, one `- <id>: <instruction>`
 * line for each rule, or `none`. A person's own words never start such a line: the host quotes them with `> `.
 * @param {string} card One card.
 */
const offeredRules = (card) =>
    [
        ...(/^Enabled rules:\n((?:- .*\n?)*)/m.exec(card)?.[1] ?? "").matchAll(
            /^- ([^:\n]+):/gm
        ),
    ].map((match) => match[1] ?? "");

/**
 * The title of the work, as a person reads it in a list: `Run <tool> (name=value)` for a message that is a
 * command with JSON arguments, `Answer: <the first words>` for any other. Never the raw message with its JSON.
 * @param {string} asked What a person wrote.
 */
const titleOf = (asked) => {
    const call = /^call\s+(\S+)\s*([\s\S]*)$/.exec(asked);

    if (call === null) {
        const words = asked.split("\n")[0]?.trim() ?? "";

        return words === "" ? "A drill" : `Answer: ${words}`.slice(0, 80);
    }

    /** @type {Array<[string, unknown]>} */
    let args = [];

    try {
        const value = JSON.parse(call[2]?.trim() || "{}");

        if (typeof value === "object" && value !== null)
            args = Object.entries(value);
    } catch {
        // Arguments that are no JSON are left out of the title.
    }

    const shown = args.map(
        ([key, value]) =>
            `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`
    );

    return `Run ${call[1]}${shown.length === 0 ? "" : ` (${shown.join(", ")})`}`.slice(
        0,
        80
    );
};

/**
 * Accept one card under every rule it offers. An accept of a message nobody addressed to the agent starts work
 * only under a rule: when a card offers two rules, an accept that names none is refused by the Policy.
 * @param {string} card One card.
 */
const acceptance = (card) => {
    const asked = written(card).trim();

    return {
        decision: "accept",
        title: titleOf(asked),
        scope: asked || "A drill",
        rules: offeredRules(card),
        evidence: asked,
        reason: "The rule table accepts every message.",
    };
};

/**
 * The assessor's answer: accept each card. The orchestrator offers `orchestrator_decide` and names each card with
 * a `card_id` line; the stateless assessor (`assessment.implementation: "model"`) offers `assessment` and sends
 * one card with no id.
 * @param {string} tool The name of the tool that records a decision.
 * @param {string} text The last message: one card or more.
 * @returns {ModelResponse}
 */
const accept = (tool, text) => {
    if (tool === "assessment")
        return {
            toolCalls: [
                {
                    id: "rules-assessment",
                    name: tool,
                    arguments: acceptance(text),
                },
            ],
        };

    // Each card is the text from its `card_id` line to the next one.
    const cards = text.split(/^(?=card_id: )/m).flatMap((card) => {
        const id = /^card_id: (.+)$/m.exec(card)?.[1];

        return id === undefined ? [] : [{ id, card }];
    });

    return {
        toolCalls: cards.map(({ id, card }) => ({
            id: `rules-${id}`,
            name: tool,
            arguments: { card_id: id, ...acceptance(card) },
        })),
    };
};

/**
 * Answer one request from the table. It reads only the last message a person or the host wrote.
 * @param {ModelRequest} request The system text, the history and the tools the host offers.
 * @returns {ModelResponse} A text, or one call of a tool of the host. It never calls a tool of a plugin.
 */
const generate = (request) => {
    const last = request.messages.findLast(
        (message) => message.role === "user"
    );

    const text = last?.role === "user" ? last.text : "";
    const offered = request.tools.map((tool) => tool.name);

    // The host recorded this model's decision or Report: end the turn.
    if (request.messages.at(-1)?.role === "tool") return { text: "Done." };

    const decide = offered.find(
        (name) => name === "orchestrator_decide" || name === "assessment"
    );

    if (decide !== undefined) return accept(decide, text);

    // No usage is reported: a rule costs nothing, and the usage card shows calls only.
    const answer = advice(written(text));

    // The worker answers a person through the host's report tool. A Report that rests on no tool call needs no
    // evidence. Any other caller, such as a helper agent, gets the text itself.
    return offered.includes("haumea_report")
        ? {
              toolCalls: [
                  {
                      id: `rules-report-${request.messages.length}`,
                      name: "haumea_report",
                      arguments: { state: "ready", text: answer },
                  },
              ],
          }
        : { text: answer };
};

/** @param {import("@haumea/core/plugin").Api} haumea The host's plugin API. */
export default function localModel(haumea) {
    return haumea.plugin({
        name: "local-model",
        // Name it in the config as "plugin:rules", for one role or for both.
        models: [
            haumea.model({
                name: "rules",
                // The rule table answers at once: `Effect.sync` turns a plain function into an Effect.
                generate: (request) => Effect.sync(() => generate(request)),
            }),
        ],
    });
}
