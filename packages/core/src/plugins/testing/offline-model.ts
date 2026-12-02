// The offline rule model: a custom model that follows fixed rules and calls no network. `haumea ask --offline`
// runs both model roles on it, so a person can drive one tool call through the real host without a model endpoint.
// It is written against the plain contract of a custom model, so a plugin's own model can copy its two halves.
import { Effect } from "effect";
import { saidForPerson } from "../../agent/refusal.ts";
import type {
    CustomModel,
    ModelRequest,
    ModelResponse,
    ModelToolCall,
    ModelToolResult,
} from "../models.ts";

/** The name of the offline model, as a config would select it (`plugin:offline`). */
export const OFFLINE_MODEL = "offline";

const DECIDE = "orchestrator_decide";
const ASSESSMENT = "assessment";
const REPORT = "haumea_report";
const HOST_PREFIX = "haumea_";

/** The one line of syntax the worker half follows, for the help text and the docs. */
export const OFFLINE_SYNTAX = 'call <tool> {"argument": "value"}';

// What a person wrote, out of a host message.

/** The lines a person wrote: the host marks each with `> `. A message without such lines is the host's own. */
const written = (text: string): string => {
    const lines = text
        .split("\n")
        .filter((line) => line.startsWith(">"))
        .map((line) => line.replace(/^> ?/, ""));

    return (lines.length === 0 ? text : lines.join("\n")).trim();
};

const lastUser = (request: ModelRequest): string => {
    const last = request.messages.findLast(
        (message) => message.role === "user"
    );

    return last?.role === "user" ? last.text : "";
};

// The assessor half: accept every card.

/** The `call` syntax in a person's message: the tool's name and the text of its arguments. */
const CALL = /^call\s+(\S+)\s*([\s\S]*)$/;

/** One argument as a person reads it in a title: a text as it is, any other value as JSON. */
const shown = (value: ModelToolCall["arguments"][string]): string =>
    typeof value === "string" ? value : JSON.stringify(value);

/** A line of at most 80 characters, with a mark when it was cut. */
const short = (text: string): string =>
    text.length <= 80 ? text : `${text.slice(0, 79).trimEnd()}…`;

/**
 * The title of the work a message asks for, as a person reads it in a list: `Run builds_env (name=HOME)` for the
 * `call` syntax, and `Answer: <the first words>` for any other text. Never the raw message with its JSON.
 */
export const offlineTitle = (asked: string): string => {
    const call = CALL.exec(asked);

    if (call === null) {
        const words = asked.split("\n")[0]?.trim() ?? "";

        return words === "" ? "Offline request" : short(`Answer: ${words}`);
    }

    const [, name = "", json = ""] = call;
    const args = Object.entries(parsed(json.trim() === "" ? "{}" : json) ?? {});

    return short(
        args.length === 0
            ? `Run ${name}`
            : `Run ${name} (${args.map(([key, value]) => `${key}=${shown(value)}`).join(", ")})`
    );
};

const acceptance = (card: string) => {
    const asked = written(card);
    const title = offlineTitle(asked);

    return {
        decision: "accept",
        title,
        scope: asked || title,
        rules: [],
        acknowledgement: "",
        reply: "",
        evidence: asked,
        ticket_id: "",
        reason: "The offline model accepts every message.",
    };
};

/** Accept each card of the last message. A card names itself with `card_id:`; a reminder lists the ids. */
const assess = (request: ModelRequest): ModelResponse => {
    const last = request.messages.at(-1);

    // The decision was recorded: end the turn.
    if (last?.role !== "user") return { text: "Decided." };

    // The stateless assessor sends one card and no id.
    if (!request.tools.some((tool) => tool.name === DECIDE))
        return {
            toolCalls: [
                {
                    id: "offline-assessment",
                    name: ASSESSMENT,
                    arguments: acceptance(last.text),
                },
            ],
        };

    const cards = last.text.split(/^Candidate card$/m).slice(1);

    const reminded = /^You did not decide these cards: (.+?)\. Call /.exec(
        last.text
    )?.[1];

    const calls = [
        ...cards.flatMap((card): Array<ModelToolCall> => {
            const id = /^card_id: (.+)$/m.exec(card)?.[1];

            return id === undefined
                ? []
                : [
                      {
                          id: `offline-decide-${id}`,
                          name: DECIDE,
                          arguments: { card_id: id, ...acceptance(card) },
                      },
                  ];
        }),
        ...(reminded?.split(", ") ?? []).map((id): ModelToolCall => ({
            id: `offline-decide-${id}`,
            name: DECIDE,
            arguments: { card_id: id, ...acceptance("") },
        })),
    ];

    // A notice of how a Ticket ended asks for nothing.
    return calls.length === 0 ? { text: "Noted." } : { toolCalls: calls };
};

// The worker half: one tool call a person asks for, then a Report of its result.

/**
 * The id of a call the offline model makes: `offline-<ticket>-<what>-<n>`. The host's system prompt names the
 * Ticket, and the count of messages grows with each turn, so no two calls of any Ticket share an id. A tool
 * that uses `call.id` as an idempotency key, and the evidence of a Report, rely on that.
 */
const callId = (request: ModelRequest, what: string): string => {
    const ticket = /^Ticket (\S+): /m.exec(request.system)?.[1] ?? "ticket";

    return `offline-${ticket.replaceAll(/[^A-Za-z0-9_-]/g, "_")}-${what}-${request.messages.length}`;
};

const report = (
    request: ModelRequest,
    args: ModelToolCall["arguments"]
): ModelResponse => ({
    toolCalls: [
        {
            id: callId(request, "report"),
            name: REPORT,
            arguments: args,
        },
    ],
});

/** The text of a result as the tool gave it: the host puts the call's id in a first line of its own. */
const resultText = (result: ModelToolResult): string =>
    result.text.replace(/^\[call [^\]]*\]\n/, "");

/** Report what one tool call answered. A call that ran is the evidence of a `ready` Report. */
const reportResult = (
    request: ModelRequest,
    result: ModelToolResult
): ModelResponse => {
    const text = resultText(result);

    const quote = (
        text.split("\n").find((line) => line.trim() !== "") ?? ""
    ).slice(0, 300);

    if (result.isError) {
        // A refusal of the host has a sentence for a person: that one is shown, not the words for an agent.
        const said = saidForPerson(text);

        return report(request, {
            state: "blocked",
            text:
                said === undefined
                    ? `${result.name} did not run, or it failed: ${text}`
                    : `${result.name} did not run. ${said}`,
        });
    }

    // The host refuses evidence without a quote, and an empty answer has no words to quote.
    if (quote.trim() === "")
        return report(request, {
            state: "blocked",
            text: `${result.name} ran and answered an empty text, so there is nothing to show.`,
        });

    return report(request, {
        state: "ready",
        text: `${result.name} answered [1]:\n${text}`,
        evidence: [
            {
                call_id: result.id,
                claim: `The answer of ${result.name}.`,
                quote,
            },
        ],
    });
};

const help = (request: ModelRequest, problem = ""): string => {
    const tools = request.tools
        .map((tool) => tool.name)
        .filter((name) => !name.startsWith(HOST_PREFIX));

    return `${problem}This is the offline rule model: no real model reads your message. Type: ${OFFLINE_SYNTAX}. Tools here: ${tools.join(", ") || "none"}.`;
};

/** Follow the `call` syntax of a person's message, or say what the syntax and the tools are. */
const follow = (request: ModelRequest): ModelResponse => {
    const asked = written(lastUser(request));
    const call = CALL.exec(asked);

    if (call === null) return report(request, helpReport(request, ""));

    const [, name = "", json = ""] = call;

    if (!request.tools.some((tool) => tool.name === name))
        return report(
            request,
            helpReport(request, `There is no tool ${name}. `)
        );

    const args = parsed(json.trim() === "" ? "{}" : json);

    if (args === undefined)
        return report(
            request,
            helpReport(
                request,
                `The arguments of ${name} must be one JSON object. `
            )
        );

    return {
        toolCalls: [
            {
                id: callId(request, "call"),
                name,
                arguments: args,
            },
        ],
    };
};

/** A help text as a Report. `ready` needs evidence once the Ticket called a tool, so then it is `blocked`. */
const helpReport = (request: ModelRequest, problem: string) => ({
    state: request.messages.some((message) => message.role === "tool")
        ? "blocked"
        : "ready",
    text: help(request, problem),
});

const parsed = (json: string): ModelToolCall["arguments"] | undefined => {
    try {
        const value: unknown = JSON.parse(json);

        // SAFETY: `JSON.parse` answered a plain object, so each of its values is JSON.
        return typeof value === "object" &&
            value !== null &&
            !Array.isArray(value)
            ? (value as ModelToolCall["arguments"])
            : undefined;
    } catch {
        return undefined;
    }
};

const work = (request: ModelRequest): ModelResponse => {
    const last = request.messages.at(-1);

    if (last?.role !== "tool") return follow(request);

    const result = last.results.at(-1);

    if (result === undefined) return follow(request);

    // The host refused the Report: say the same as `blocked`, which needs no evidence, with the host's reason.
    if (result.name === REPORT)
        return result.isError
            ? report(request, {
                  state: "blocked",
                  text: `The host refused the offline model's Report: ${resultText(result)}`,
              })
            : { text: "Reported." };

    return reportResult(request, result);
};

/**
 * The offline rule model, for both roles. As the assessor it accepts every card. As the worker it follows one
 * syntax: `call <tool> {json arguments}` makes that one call and reports its result with the call as evidence;
 * any other text gets a Report that names the syntax and the tools. It grants nothing: each call it asks for
 * passes the Policy, the hooks, Approvals and the Journal as a real model's call does.
 */
export const offlineModel: CustomModel = {
    name: OFFLINE_MODEL,
    generate: (request) =>
        Effect.sync(() =>
            request.tools.some(
                (tool) => tool.name === DECIDE || tool.name === ASSESSMENT
            )
                ? assess(request)
                : work(request)
        ),
};
