// The recovery of a Ticket's tool calls after a restart or a stop (invariants 5 and 6): every call in the
// transcript gets a result before the next model turn, and the calls whose effect nobody can know are named for a
// person. `recoveryOf` is the rule, as a pure function. `recoverCutCalls` carries it out after a restart, and
// `interruptCutCalls` is the stop's part. Both hold the Ticket's recovery lock (`recovery-lock.ts`) while they write
// Journal outcomes.
import { Data, Effect } from "effect";
import type { Journal, CallIntent } from "../agent/journal.ts";
import { type ToolCall, toolResults, unansweredCalls } from "../agent/loop.ts";
import {
    capped,
    errorOutput,
    type AgentTool,
    type ToolOutput,
} from "../agent/tool.ts";
import { type Ticket, currentAssignment } from "../core/models/ticket.ts";
import type { Store } from "../core/ports.ts";
import type { EngineCalls } from "./engine-calls.ts";
import type { Guard } from "./guard.ts";
import type { HostToolRules } from "./host/tool-catalog.ts";
import {
    canReconcile,
    isReconciled,
    reconcileWrite,
} from "./reconcile-write.ts";
import type { RecoveryLock } from "./recovery-lock.ts";
import type { ExecutorSettings, Uncertain } from "./runtime.ts";
import { runGated, type CallGates } from "./tool/gates.ts";

/** The text of a cut call that may not run again. */
export const INTERRUPTED =
    "interrupted: the host restarted while this call ran. It may or may not have taken effect. Check its effect before you call it again.";

/** The text of a call that the model made but that never ran, such as one that waited for an approval. */
export const NOT_RUN =
    "not run: the host restarted before this call ran. It had no effect. Call it again if you still need it.";

/** What the Journal, the tools and the Policy say of one call that has no result in the transcript. */
export interface CutCallFacts {
    /** The outcome in the Journal, when the crash came after it and before the transcript got the result. */
    readonly saved: ToolOutput | undefined;
    /** The intent, written before a guarded call runs. A host tool writes none. */
    readonly intent: CallIntent | undefined;
    readonly isHostTool: boolean;
    /** The tool of the intent, when it is connected now. */
    readonly tool: AgentTool | undefined;
    /** Whether the call was a read and the current Policy still makes it one. */
    readonly stillRead: boolean;
    /**
     * The Journal's record under the call's id is of another tool: a record of before the host made the call ids
     * (`uniqueCallIds`), when a later call of the model took the id of an earlier one and its own intent was
     * dropped. The record says nothing of this call.
     */
    readonly foreign?: { readonly callId: string; readonly tool: string };
}

/** What recovery does with one cut call. */
export type Recovery = Data.TaggedEnum<{
    /** The call finished: its saved outcome only missed the transcript. An unknown one is named again. */
    UseSaved: {
        readonly output: ToolOutput;
        readonly uncertain: Uncertain | undefined;
    };
    /** No intent: the call never started, for example it waited for an approval. */
    NeverRan: {};
    /** A host tool writes no intent, so nobody knows how far it came. It changes only the Ticket's own records. */
    HostToolCut: {};
    /** A cut read that the Policy still allows runs again. */
    ReplayRead: { readonly intent: CallIntent; readonly tool: AgentTool };
    /** A cut write whose tool can look it up: the tool says whether it happened. */
    AskTool: { readonly intent: CallIntent; readonly tool: AgentTool };
    /** Nobody can know whether the call took effect: a person must check. */
    Uncertain: { readonly intent: CallIntent };
    /**
     * The call has no record of its own (`CutCallFacts.foreign`): whether it ran, nobody knows. A person must
     * check, and the record of the other call stays as it is.
     */
    Unrecorded: { readonly callId: string; readonly tool: string };
}>;

/** Make one of the recoveries. */
export const Recovery = Data.taggedEnum<Recovery>();

const uncertainOf = (intent: CallIntent): Uncertain => ({
    callId: intent.id,
    tool: intent.tool,
});

/**
 * The recovery rule: which recovery one cut call gets. A missing outcome never proves that the call did not happen
 * (invariant 5), so only a read runs again, and only a write's own tool may say what became of it.
 */
export const recoveryOf = (facts: CutCallFacts): Recovery => {
    const { saved, intent, tool } = facts;

    // Another call's record is no evidence of this one: not its saved result, and not that it never ran.
    if (facts.foreign !== undefined) return Recovery.Unrecorded(facts.foreign);

    if (saved !== undefined) {
        // The first record of an unknown write may be lost with the crash, so it is made again.
        const unknownWrite =
            saved.unknownOutcome === true && intent?.replay === "unsafe";

        return Recovery.UseSaved({
            output: saved,
            uncertain: unknownWrite ? uncertainOf(intent) : undefined,
        });
    }

    if (intent === undefined)
        return facts.isHostTool ? Recovery.HostToolCut() : Recovery.NeverRan();

    if (tool !== undefined && facts.stillRead)
        return Recovery.ReplayRead({ intent, tool });

    if (tool !== undefined && canReconcile(intent, tool))
        return Recovery.AskTool({ intent, tool });

    return Recovery.Uncertain({ intent });
};

/** What the recovery of a Ticket's calls reads and writes. */
export interface RecoveryDeps {
    readonly journal: Journal["Service"];
    readonly store: Store["Service"];
    readonly calls: Pick<
        EngineCalls["Service"],
        "recordUncertain" | "checkUncertain"
    >;
    readonly guard: Pick<Guard, "tierOf">;
    readonly gates: CallGates;
    /** The tools by name, read at each use. */
    readonly toolsByName: () => ReadonlyMap<string, AgentTool>;
    readonly hostTools: Pick<HostToolRules, "names">;
    readonly config: Pick<ExecutorSettings["Service"], "maxResultChars">;
    /** The lock that the stop of the same Ticket holds too (`interruptCutCalls`). */
    readonly lock: RecoveryLock;
}

/**
 * Give every tool call of the Ticket a result, after a restart and before a new session reads the transcript. The
 * results go into the transcript in one message. Answers the calls that stay uncertain; a second repair finds
 * nothing to do.
 */
export const recoverCutCalls = (
    deps: RecoveryDeps,
    ticket: Ticket
): Effect.Effect<ReadonlyArray<Uncertain>> => {
    const { journal } = deps;

    const repair = Effect.gen(function* () {
        const stored = (yield* deps.store.ticket(ticket.id)) ?? ticket;

        yield* closeConfirmed(deps, stored);

        const unanswered = unansweredCalls(
            yield* journal.transcript(ticket.id)
        );

        const answered = yield* Effect.forEach(unanswered, (call) =>
            recoverCall(deps, stored, call)
        );

        // Inner calls have no transcript entry. They follow the same rule, from their intents.
        const inner = yield* Effect.forEach(
            yield* journal.unfinished(ticket.id),
            (intent) =>
                recoverCall(deps, stored, {
                    id: intent.id,
                    name: intent.tool,
                    args: intent.args,
                })
        );

        if (unanswered.length > 0)
            yield* journal.append(
                ticket.id,
                toolResults(
                    unanswered,
                    answered.map((call) => call.output)
                )
            );

        return [...answered, ...inner].flatMap((call) =>
            call.uncertain === undefined ? [] : [call.uncertain]
        );
    });

    return deps.lock.holding(ticket.id, repair);
};

/** The result of one recovered call, and the call itself when it stays uncertain. */
interface Recovered {
    readonly output: ToolOutput;
    readonly uncertain?: Uncertain | undefined;
}

/** Read what is known of one cut call, decide its recovery, and carry it out. */
const recoverCall = (deps: RecoveryDeps, ticket: Ticket, call: ToolCall) =>
    Effect.gen(function* () {
        const facts = yield* cutCallFacts(deps, ticket, call);

        return yield* carryOut(deps, ticket, recoveryOf(facts));
    });

const cutCallFacts = (deps: RecoveryDeps, ticket: Ticket, call: ToolCall) =>
    Effect.gen(function* () {
        const saved = yield* deps.journal.outcome(ticket.id, call.id);
        const intent = yield* deps.journal.intent(ticket.id, call.id);

        const tool =
            intent === undefined
                ? undefined
                : deps.toolsByName().get(intent.tool);

        // A replay is a new action: the current Policy must still make it `read` (invariant 7). The Policy is
        // asked only for a call that could be replayed.
        const stillRead =
            saved === undefined &&
            intent?.replay === "safe" &&
            tool !== undefined &&
            (yield* deps.guard.tierOf(ticket, intent.tool, intent.args)) ===
                "read";

        const facts: CutCallFacts = {
            saved,
            intent,
            isHostTool: deps.hostTools.names.has(call.name),
            tool,
            stillRead,
        };

        return intent !== undefined && intent.tool !== call.name
            ? { ...facts, foreign: { callId: call.id, tool: call.name } }
            : facts;
    });

const carryOut = (
    deps: RecoveryDeps,
    ticket: Ticket,
    recovery: Recovery
): Effect.Effect<Recovered> =>
    Effect.gen(function* () {
        switch (recovery._tag) {
            case "UseSaved": {
                const { uncertain } = recovery;

                if (uncertain !== undefined)
                    yield* deps.calls.recordUncertain(ticket.id, [uncertain]);

                // The history keeps a saved outcome as it keeps a new result: cut when it is too long.
                return {
                    output: capped(recovery.output, deps.config.maxResultChars),
                    uncertain,
                };
            }

            case "NeverRan":
                return { output: errorOutput(NOT_RUN) };

            case "HostToolCut":
                return { output: errorOutput(INTERRUPTED) };

            case "ReplayRead": {
                const { intent, tool } = recovery;
                const output = yield* replayRead(deps, ticket, intent, tool);

                yield* saveOutcome(deps, ticket.id, intent.id, output);

                return { output };
            }

            case "AskTool": {
                const { intent, tool } = recovery;

                const output = yield* reconcileWrite(
                    deps,
                    ticket,
                    intent,
                    tool
                );

                if (output === undefined)
                    return yield* recordAsUncertain(deps, ticket, intent);

                yield* saveOutcome(deps, ticket.id, intent.id, output);

                return { output };
            }

            case "Uncertain":
                return yield* recordAsUncertain(deps, ticket, recovery.intent);

            case "Unrecorded": {
                const uncertain: Uncertain = recovery;

                // The Journal's row under this id is another call's, so only the Ticket records this one.
                yield* deps.calls.recordUncertain(ticket.id, [uncertain]);

                return {
                    output: {
                        ...errorOutput(INTERRUPTED),
                        unknownOutcome: true,
                    },
                    uncertain,
                };
            }
        }
    });

/**
 * Run a cut read again. A replay passes the gates as the first run did: a refusal that came since then holds for
 * it too. A refused replay ran nothing, so its result is the refusal, and nobody has to check an effect.
 */
const replayRead = (
    deps: RecoveryDeps,
    ticket: Ticket,
    intent: CallIntent,
    tool: AgentTool
) =>
    Effect.gen(function* () {
        const replay = yield* runGated(
            deps.gates,
            {
                ticket,
                callId: intent.id,
                tool: intent.tool,
                args: intent.args,
                tier: "read",
                purpose: "replay",
            },
            tool,
            // A gate may wait: the Policy is read again after it.
            () =>
                Effect.map(
                    deps.guard.tierOf(ticket, intent.tool, intent.args),
                    (tier) =>
                        tier === "read"
                            ? undefined
                            : `The Policy or Mandate changed: ${intent.tool} is ${tier} now.`
                )
        );

        return replay._tag === "Ran" ? replay.output : errorOutput(replay.why);
    });

/**
 * The Ticket records an uncertain call before the call gets its result: a crash between the two finds the intent
 * without an outcome again.
 */
const recordAsUncertain = (
    deps: RecoveryDeps,
    ticket: Ticket,
    intent: CallIntent
) =>
    Effect.gen(function* () {
        const uncertain = uncertainOf(intent);
        const output = { ...errorOutput(INTERRUPTED), unknownOutcome: true };

        yield* deps.calls.recordUncertain(ticket.id, [uncertain]);
        yield* deps.journal.finish(intent.id, output, ticket.id);

        return { output, uncertain };
    });

/** Save a recovered outcome. A confirmed one also closes the Ticket's uncertain entry of the call. */
const saveOutcome = (
    deps: Pick<RecoveryDeps, "journal" | "calls">,
    ticketId: string,
    callId: string,
    output: ToolOutput
) =>
    Effect.gen(function* () {
        yield* deps.journal.finish(callId, output, ticketId);

        if (isReconciled(output))
            yield* deps.calls.checkUncertain(ticketId, callId);
    });

/**
 * Close the Ticket's uncertain entries that can be closed now. A crash may have come between a confirmed outcome
 * and the Ticket's record of it; a stop may have interrupted a write before recovery could ask its tool; and a
 * write may have ended with an unknown outcome while its tool can look it up.
 */
const closeConfirmed = (deps: RecoveryDeps, ticket: Ticket) =>
    Effect.gen(function* () {
        for (const entry of ticket.uncertain ?? []) {
            if (entry.checkedAt !== undefined) continue;

            const saved = yield* deps.journal.outcome(ticket.id, entry.callId);

            if (isReconciled(saved)) {
                yield* deps.calls.checkUncertain(ticket.id, entry.callId);
                continue;
            }

            // A call that a stop interrupted, and a call whose own tool could not tell (a failure it did not
            // classify, a deadline, a lost answer), are asked again. The tool answers for a write only.
            if (saved?.text !== INTERRUPTED && saved?.unknownOutcome !== true)
                continue;

            const intent = yield* deps.journal.intent(ticket.id, entry.callId);

            const tool =
                intent === undefined
                    ? undefined
                    : deps.toolsByName().get(intent.tool);

            if (intent === undefined || tool === undefined) continue;

            const output = yield* reconcileWrite(deps, ticket, intent, tool);

            if (output !== undefined)
                yield* saveOutcome(deps, ticket.id, intent.id, output);
        }
    });

/**
 * The stop's part: the calls that a stop cut. Each has an intent and no outcome, so its effect is unknown.
 * `record` gets them first, then each gets an `interrupted` result. Answers them.
 */
export const interruptCutCalls = (options: {
    readonly journal: Journal["Service"];
    readonly lock: RecoveryLock;
    readonly ticketId: string;
    /** Record the cut calls on the Ticket. It runs before they get a result: a crash between finds them again. */
    readonly record: (cut: ReadonlyArray<Uncertain>) => Effect.Effect<void>;
    /**
     * The Assignment that stops. A replacement owns the unfinished calls from the instant its Assignment commits,
     * even before its launch, so ownership is checked in the transaction that accounts for them.
     */
    readonly owner?: {
        readonly store: Store["Service"];
        readonly assignmentId: string;
    };
}): Effect.Effect<ReadonlyArray<Uncertain>> => {
    const { journal, ticketId, record, owner } = options;

    const interrupt = Effect.gen(function* () {
        if (owner !== undefined) {
            const ticket = yield* owner.store.ticket(ticketId);

            if (
                ticket !== undefined &&
                currentAssignment(ticket)?.id !== owner.assignmentId
            )
                return [];
        }

        const cut = (yield* journal.unfinished(ticketId)).map(uncertainOf);

        if (cut.length > 0) yield* record(cut);

        yield* Effect.forEach(
            cut,
            (call) =>
                journal.finish(call.callId, errorOutput(INTERRUPTED), ticketId),
            { discard: true }
        );

        return cut;
    });

    return options.lock.holding(
        ticketId,
        owner === undefined ? interrupt : owner.store.transact(interrupt)
    );
};
