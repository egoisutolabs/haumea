// The contract and entry point for running one Ticket with a scripted model, its optional process
// restarts, and the read of the final records.
import { Effect, type Layer, References } from "effect";
import type { Prompt } from "effect/ai";
import type { CallIntent } from "../../agent/journal.ts";
import type { ToolArgs, ToolOutput } from "../../agent/tool.ts";
import type { ApprovalRecord, ApprovalRequest } from "../../core/approvals.ts";
import type { Report } from "../../core/models/report.ts";
import type { Ticket } from "../../core/models/ticket.ts";
import type { PolicyConfig } from "../../core/policy/config.ts";
import { type OutboundMessage, Store } from "../../core/ports.ts";
import type { ReportArgs } from "../../executor/report-tool.ts";
import type { Erased } from "../declared/host.ts";
import type { LoadOptions, PluginGiven } from "./load.ts";
import type { StandInTool } from "./stand-in.ts";
import { checkedToolRules } from "./policy.ts";
import {
    ticketProcess,
    ticketState,
    type TicketState,
} from "./ticket/process.ts";
import { TICKET_ID } from "./ticket/script.ts";

// The contract.

/** A model's proposed call. Its id stays the same if recovery repeats a read. */
export interface TicketCall {
    readonly id: string;
    readonly tool: string;
    readonly args: ToolArgs;
}

/** One model turn: tool calls, helper findings, or arguments for the real haumea_report tool. */
export type TicketTurn =
    | { readonly text: string }
    | { readonly calls: ReadonlyArray<TicketCall> }
    | { readonly report: typeof ReportArgs.Type };

/** Suspend after an intent is stored, or after a tool returns but before its outcome is stored. */
export interface TicketCut {
    readonly callId: string;
    readonly at: "intent" | "outcome";
}

/** The script and optional cut point of one process. */
export interface TicketScript {
    readonly turns: ReadonlyArray<TicketTurn>;
    readonly stopAt?: TicketCut;
}

/**
 * The test supplies authority explicitly. Only the synthetic person's admission is added. `name`, `settings` and
 * `secrets` are those of `loadPlugin`: each process of the Ticket loads the plugin with them.
 */
export interface RunTicketOptions
    extends
        TicketScript,
        Pick<LoadOptions, "name" | "settings" | "secrets" | "dataRoot"> {
    /** The plugin to run the Ticket with. Give this, or `plugins`, or both. */
    readonly plugin?: PluginGiven;
    /**
     * Several plugins that load together, as a real setup has them: a guard plugin and the plugin whose tools
     * it guards. The hooks of all of them see every call.
     */
    readonly plugins?: ReadonlyArray<PluginGiven>;
    /**
     * Tools that stand in for ones no plugin of the test has, such as a tool of a tool server: each has a name
     * and a canned answer. The Policy and the hooks decide their calls as for a real tool.
     */
    readonly tools?: ReadonlyArray<StandInTool>;
    readonly policy: Pick<PolicyConfig, "tools">;
    readonly text?: string;
    /** A required answer when a confirm call asks. Missing answers fail the test. */
    readonly answerApproval?: (request: ApprovalRequest) => "approve" | "deny";
    /** Deadline for each process, including Approval callbacks. Default: 10 seconds. */
    readonly timeoutMs?: number;
    /**
     * A Layer in place of the plugins' own: a fake client for a whole Ticket run. No plugin's own Layer is
     * built, so it must give every service the parts of the test's plugins read.
     */
    readonly layer?: Layer.Layer<never, Erased, Erased>;
    /**
     * Print every log line of the host. By default a test prints only warnings and errors: the cause of a hook
     * or a tool that failed inside the plugin is there, under `a plugin's toolCall hook failed`.
     */
    readonly log?: boolean;
}

/** One invocation of a plugin tool. A cut read can have two invocations with the same id. */
export interface TicketInvocation extends TicketCall {
    readonly output?: ToolOutput;
}

/**
 * A model call that got a failure result without invoking a plugin tool: a call the Policy or a hook refused, and
 * a Report the host refused (tool `haumea_report`), such as a quote that is not in the cited result.
 */
export interface TicketRefusal {
    readonly id: string;
    readonly tool: string;
    readonly reason: string;
}

/** A snapshot after shutdown. Records and invocations include earlier processes of this test. */
export interface TicketRun {
    readonly ticket: Ticket;
    readonly report: Report | undefined;
    readonly calls: ReadonlyArray<TicketInvocation>;
    readonly refused: ReadonlyArray<TicketRefusal>;
    readonly approvals: ReadonlyArray<ApprovalRecord>;
    readonly messages: ReadonlyArray<OutboundMessage>;
    readonly journal: {
        readonly intents: ReadonlyArray<CallIntent>;
        readonly outcomes: ReadonlyArray<{
            readonly id: string;
            readonly output: ToolOutput;
        }>;
        readonly transcript: ReadonlyArray<Prompt.Message>;
    };
    /**
     * The system prompt of the worker's last model turn, as the host built it: a test reads here what the
     * plugins' notes told the worker. Empty when no model turn ran.
     */
    readonly system: string;
    /**
     * The progress lines that the tools showed with `call.progress`, in order, each as a watching person reads
     * it: `<tool>: <line>`. They are a live preview only: no record of the Ticket holds them.
     */
    readonly progress: ReadonlyArray<string>;
    readonly stoppedAt: TicketCut | undefined;
    /** Start one new process on this state, using the real restart rule and call reconciliation. Use once. */
    readonly restart: (script: TicketScript) => Effect.Effect<TicketRun>;
}

// Read the final records without changing the stopped process's state.

/** Capture durable records and tool invocations. Refusals come from the real agent transcript. */
export const ticketSnapshot = (state: TicketState) =>
    Effect.gen(function* () {
        const store = yield* Store;
        const ticket = yield* store.ticket(TICKET_ID);

        if (ticket === undefined)
            throw new Error("The Engine did not create the test Ticket.");
        const transcript = yield* state.journal.transcript(TICKET_ID);
        const refused: Array<TicketRefusal> = [];
        const invoked = new Set(state.calls.map((call) => call.id));

        for (const message of transcript) {
            if (message.role !== "tool") continue;

            for (const part of message.content) {
                if (
                    part.type !== "tool-result" ||
                    !part.isFailure ||
                    invoked.has(part.id)
                )
                    continue;

                const text =
                    typeof part.result === "string"
                        ? part.result
                        : JSON.stringify(part.result);

                const prefix = `[call ${part.id}]\n`;
                refused.push({
                    id: part.id,
                    tool: part.name,
                    reason: text.startsWith(prefix)
                        ? text.slice(prefix.length)
                        : text,
                });
            }
        }

        const approvals = yield* Effect.forEach(
            [...state.approvals.keys()],
            (id) => state.log.get(id)
        );

        return {
            ticket,
            report: ticket.reports.at(-1),
            calls: [...state.calls],
            refused,
            approvals: approvals.flatMap((record) =>
                record === undefined ? [] : [record]
            ),
            messages: [...state.messages],
            system: state.systems.at(-1) ?? "",
            progress: [...state.progress],
            journal: {
                transcript,
                intents: [...state.intents.values()],
                outcomes: [...state.outcomes].map(([id, output]) => ({
                    id,
                    output,
                })),
            },
        };
    }).pipe(Effect.provideContext(state.context));

// The entry point.

const DEFAULT_TIMEOUT = 10_000;

/**
 * Run ONE Ticket through the real Engine, effect queue, Executor, tool guard, call permission and Journal, as an
 * Effect in the caller's fiber. The model turns, accepting assessment and person's messages are scripted. Source
 * sends are captured. Plugin loading, lifecycle, tools and hooks are real. The caller's services reach the whole
 * run: its Clock (with a `TestClock`, the test moves the time: the harness itself waits in steps of 5
 * milliseconds, so move the clock until the fiber is done, as `passingTime` does), its HTTP client for the
 * plugins' parts, and its log. A failure of the run, a model script that ran out and the harness's own deadline
 * are defects.
 * State uses memory adapters, whose transactions do not roll back. This does not test SQLite durability.
 * A named cut suspends a Journal boundary, then closes the process scope. restart() builds a fresh
 * process on the retained state and uses the real restart rule and reconciliation. This models a
 * lost process at that boundary, not an OS crash: plugin finalizers still run.
 */
export const ticketRun = (
    options: RunTicketOptions
): Effect.Effect<TicketRun> =>
    Effect.gen(function* () {
        const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT;

        if (!Number.isFinite(timeout) || timeout <= 0)
            throw new Error("timeoutMs must be positive and finite.");

        // A tier that does not exist fails here with its name, not later as an Approval nobody answers.
        const checked = {
            ...options,
            policy: { tools: checkedToolRules(options.policy) },
        };

        const state = yield* Effect.scoped(ticketState);
        let generation = 0;

        const run = (script: TicketScript): Effect.Effect<TicketRun> =>
            Effect.gen(function* () {
                const process = generation++;

                const stoppedAt = yield* Effect.scoped(
                    ticketProcess(state, checked, script, process).pipe(
                        Effect.timeout(timeout),
                        // The host's progress lines would fill a test's output. Warnings and errors stay: the
                        // cause of a hook or a tool that failed inside the plugin is one of them.
                        options.log === true
                            ? (ran) => ran
                            : Effect.provideService(
                                  References.MinimumLogLevel,
                                  "Warn"
                              )
                    )
                ).pipe(Effect.orDie);

                const snapshot = yield* ticketSnapshot(state);
                let restarted = false;

                return {
                    ...snapshot,
                    stoppedAt,
                    restart: (next: TicketScript) =>
                        Effect.suspend(() => {
                            if (restarted)
                                throw new Error(
                                    "This Ticket process has already restarted."
                                );

                            if (stoppedAt === undefined)
                                throw new Error(
                                    "Only a Ticket stopped at a named cut can restart."
                                );
                            restarted = true;

                            return run(next);
                        }),
                };
            });

        return yield* run(options);
    });
