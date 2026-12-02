// What the records know of one piece of work, read one time for the views that tell why it waits: its tool calls
// as steps, the newest message its agent read, the Approval each call asked for, and an Approval in full so a
// person can judge it. It only reads.
import { Effect, Option, Schema } from "effect";
import { Journal } from "../../agent/journal.ts";
import { decodeArgs } from "../../agent/loop.ts";
import type { ToolArgs } from "../../agent/tool.ts";
import {
    ApprovalLog,
    type ApprovalRecord,
    type ApprovalRequest,
} from "../../core/approvals.ts";
import { isOpen, type Ticket } from "../../core/models/ticket.ts";
import { PolicySource } from "../../core/ports.ts";
import { Toolbox } from "../../tools/mcp.ts";
import { type ApprovalView, approvalView } from "../inbox.ts";
import { decidingRule } from "../tickets/calls.ts";
import type { CallsKnown } from "./reason.ts";
import {
    approvalIdOf,
    callIds,
    callSteps,
    lastInput,
    type CallFacts,
} from "./steps.ts";

/** The most characters of the arguments of one Approval. */
const ARGS_CHARS = 20_000;

// The arguments of a step are JSON, cut when they are very long: then they do not parse, and no rule reads them.
const readJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** Make the reads, on the records they show. */
export const workFacts = Effect.gen(function* () {
    const journal = yield* Journal;
    const policies = yield* PolicySource;
    // The log and the tools are there in a running haumea; a view built on fewer services reads less.
    const log = Option.getOrUndefined(yield* Effect.serviceOption(ApprovalLog));

    const toolbox = Option.getOrUndefined(yield* Effect.serviceOption(Toolbox));

    /** The calls of `ticket`, as steps, with the newest Input its agent read and the Approval of each call. */
    const knownOf = (ticket: Ticket): Effect.Effect<CallsKnown> =>
        Effect.gen(function* () {
            const transcript = yield* journal.transcript(ticket.id);

            const facts = new Map(
                yield* Effect.forEach(callIds(transcript), (id) =>
                    Effect.gen(function* () {
                        const found: CallFacts = {
                            intent: yield* journal.intent(ticket.id, id),
                            approval:
                                log === undefined
                                    ? undefined
                                    : yield* log.get(
                                          approvalIdOf(ticket.id, id)
                                      ),
                        };

                        return [id, found] as const;
                    })
                )
            );

            return {
                steps: callSteps(
                    transcript,
                    yield* policies.current,
                    (id) =>
                        facts.get(id) ?? {
                            intent: undefined,
                            approval: undefined,
                        },
                    !isOpen(ticket)
                ),
                lastInput: lastInput(transcript),
                approvalOf: (callId: string): ApprovalRecord | undefined =>
                    facts.get(callId)?.approval,
            };
        });

    /**
     * A pending Approval with what a person needs to judge it: what the tool is, whether it says that it only
     * reads, the arguments in full, who asked for the work, what the agent said before the call, and the rule
     * of the Policy that makes it ask.
     */
    const approvalOf = (
        request: ApprovalRequest,
        ticket: Ticket,
        console: string | undefined,
        known: CallsKnown
    ): Effect.Effect<ApprovalView> =>
        Effect.gen(function* () {
            const callId = request.id.slice(ticket.id.length + 1);
            const step = known.steps.find((entry) => entry.id === callId);

            const tool = toolbox?.tools.find(
                (entry) => entry.name === request.tool
            );

            const policy = yield* policies.current;

            const args: ToolArgs =
                step === undefined
                    ? {}
                    : Option.getOrElse(
                          Option.flatMap(readJson(step.input), decodeArgs),
                          (): ToolArgs => ({})
                      );

            return {
                ...approvalView(request, console),
                callId,
                // The first line of the tool's own description: what it is, in its author's words.
                description: (tool?.description ?? "")
                    .split("\n")[0]
                    ?.slice(0, 240),
                // The tool's own claim. haumea does not check it: the tier of the rule is what decides.
                readOnly: tool?.readOnlyHint,
                args: step?.input.slice(0, ARGS_CHARS),
                why: step?.why,
                rule: decidingRule(policy, request.tool, args),
                askedAt: known.approvalOf(callId)?.askedAt || undefined,
                askedBy: {
                    name: ticket.mandate.actor.name ?? ticket.mandate.actor.id,
                    source: ticket.mandate.basis.source,
                    // The work is haumea's own start, from an event: nobody asked for it in words.
                    explicit: ticket.mandate.strength === "explicit",
                },
            };
        });

    return { knownOf, approvalOf };
});

export type WorkFacts = Effect.Success<typeof workFacts>;
