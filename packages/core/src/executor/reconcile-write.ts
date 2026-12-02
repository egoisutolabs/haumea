// A tool's read of a cut write (the glossary's "Reconcile"): ask the tool whether the write happened, under the
// current Policy and unless a gate refuses, without running the write again and without a new approval.
import { Effect } from "effect";
import type { CallIntent } from "../agent/journal.ts";
import {
    errorOutput,
    textOutput,
    type AgentTool,
    type ToolOutput,
} from "../agent/tool.ts";
import type { Ticket } from "../core/models/ticket.ts";
import type { Guard } from "./guard.ts";
import { ticketFacts, type CallGates } from "./tool/gates.ts";

const DONE = "The host confirmed after a restart that this call took effect.";

const NOT_DONE =
    "The host confirmed after a restart that this call did not happen. You may call it again if you still need it.";

const NOTE = " The host confirmed this outcome by the tool's reconcile.";

/** What `reconcileWrite` holds while the tool could not tell. Nobody reads its text: the caller gets nothing. */
const COULD_NOT_TELL: ToolOutput = {
    ...errorOutput("The tool could not tell whether the call took effect."),
    unknownOutcome: true,
};

/** Whether the Journal holds the host's confirmed reconciliation outcome. */
export const isReconciled = (output: ToolOutput | undefined) =>
    output !== undefined &&
    output.unknownOutcome !== true &&
    (output.reconciled !== undefined ||
        // Older Journals recorded these exact host messages before they had a reconciliation field.
        (output.text === DONE && !output.isError) ||
        (output.text === NOT_DONE && output.isError));

/** Whether a cut call is a write that its tool can look up. A read is replayed instead, and never looked up. */
export const canReconcile = (intent: CallIntent, tool: AgentTool) =>
    intent.replay === "unsafe" && tool.reconcile !== undefined;

/** The saved result of a tool's answer, or `COULD_NOT_TELL`. */
const confirmedOutput = (answer: "done" | "not done" | undefined) => {
    if (answer === "done")
        return { ...textOutput(DONE + NOTE), reconciled: answer };

    if (answer === "not done")
        return { ...errorOutput(NOT_DONE + NOTE), reconciled: answer };

    return COULD_NOT_TELL;
};

/**
 * Read a write's outcome without calling `run` or asking for a new write approval. Answers the confirmed result,
 * or nothing: the call cannot be looked up, the Policy denies it now, a gate refused the lookup, or the tool could
 * not tell.
 *
 * The gates are asked with the purpose `reconcile`, and only a refusal of theirs stops the lookup. A gate's wish
 * that a person confirms the call is a wish about the write: the write ran, or did not, before the restart, and
 * the lookup writes nothing. So a write that a hook or the tier `confirm` guards is looked up as any other write:
 * a write that a team guards most is the one whose outcome must not stay unknown for want of a question.
 */
export const reconcileWrite = (
    deps: {
        readonly guard: Pick<Guard, "tierOf">;
        readonly gates: CallGates;
    },
    ticket: Ticket,
    intent: CallIntent,
    tool: AgentTool
): Effect.Effect<ToolOutput | undefined> =>
    Effect.gen(function* () {
        const reconcile = tool.reconcile;

        if (!canReconcile(intent, tool) || reconcile === undefined)
            return undefined;

        const tierNow = deps.guard.tierOf(ticket, intent.tool, intent.args);
        const tier = yield* tierNow;

        const skipped = (why: string) =>
            Effect.as(
                Effect.logInfo(
                    `reconcile of ${intent.tool} was not asked: ${why}`,
                    { ticket: ticket.id, call: intent.id }
                ),
                undefined
            );

        if (tier === "deny")
            return yield* skipped("the Policy denies the tool now");

        const objection = yield* deps.gates.before({
            ticket,
            callId: intent.id,
            tool: intent.tool,
            args: intent.args,
            tier,
            purpose: "reconcile",
        });

        if (objection?._tag === "Refuse") return yield* skipped(objection.why);

        // A gate may wait: the Policy is read again after it.
        if ((yield* tierNow) === "deny")
            return yield* skipped("the Policy denies the tool now");

        // A lookup is not a run of the write, so it sends no tool-result notice.
        const answer = yield* reconcile(intent.args, {
            id: intent.id,
            ticket: ticketFacts(ticket),
        });

        const output = confirmedOutput(answer);

        return output.unknownOutcome === true ? undefined : output;
    });
