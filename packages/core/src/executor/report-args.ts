// The arguments of the report tool: their form for the model, and the Report they make.
import { Schema } from "effect";
import { ReportState } from "../core/models/report.ts";
import type { ReportInput } from "../core/ports.ts";

export const ReportArgs = Schema.Struct({
    state: ReportState,
    text: Schema.String,
    evidence: Schema.optionalKey(
        Schema.Array(
            Schema.Struct({
                call_id: Schema.String,
                claim: Schema.String,
                quote: Schema.optionalKey(Schema.String),
            })
        )
    ),
    unchecked: Schema.optionalKey(Schema.String),
    verify: Schema.optionalKey(
        Schema.Struct({
            thread_key: Schema.String,
            minutes: Schema.optionalKey(Schema.Number),
        })
    ),
});

/** The Report of the tool's arguments. Evidence and what was not checked go only with `ready`. */
export const toReportInput = (args: typeof ReportArgs.Type): ReportInput => {
    const base: ReportInput = { state: args.state, text: args.text };

    if (args.state !== "ready") return base;

    // A missing quote stays missing: the check refuses the entry and says why.
    const evidence = (args.evidence ?? []).map((entry) => ({
        callId: entry.call_id,
        claim: entry.claim,
        quote: (entry.quote ?? "").trim(),
    }));

    const unchecked = (args.unchecked ?? "").trim();
    const withEvidence = evidence.length === 0 ? base : { ...base, evidence };

    const withUnchecked =
        unchecked === "" ? withEvidence : { ...withEvidence, unchecked };

    return args.verify === undefined
        ? withUnchecked
        : {
              ...withUnchecked,
              verify: {
                  thread: args.verify.thread_key,
                  minutes: args.verify.minutes ?? 0,
              },
          };
};

/** The arguments as the model reads them. */
export const parameters = {
    type: "object",
    properties: {
        state: { type: "string", enum: [...ReportState.literals] },
        text: { type: "string" },
        evidence: {
            type: "array",
            description:
                "For ready: the tool calls that show the result, numbered from 1 in this order; cite them in the text as [1], [2]. The host checks that each call succeeded and that its result holds the quote, and lists them under the result as numbered references.",
            items: {
                type: "object",
                properties: {
                    call_id: {
                        type: "string",
                        description:
                            "The id of the tool call, as in the line `[call <id>]` at the top of its result.",
                    },
                    claim: {
                        type: "string",
                        description: "What the call showed.",
                    },
                    quote: {
                        type: "string",
                        description:
                            "The words of the result that show it, copied exactly as the tool gave them: one line or value, not the whole result.",
                    },
                },
                required: ["call_id", "claim", "quote"],
            },
        },
        unchecked: {
            type: "string",
            description:
                "For ready: what you did not check. Empty when you checked everything.",
        },
        verify: {
            type: "object",
            description:
                "For ready after a fix: the Thread whose next event confirms it, such as the monitor of the alert. The Ticket stays open until that event, or until a person answers after the wait.",
            properties: {
                thread_key: { type: "string" },
                minutes: {
                    type: "number",
                    description:
                        "How long to wait. The default is 120, at most 1440.",
                },
            },
            required: ["thread_key"],
        },
    },
    required: ["state", "text"],
};
