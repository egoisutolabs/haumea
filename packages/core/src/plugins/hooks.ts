// Plugin observations of activity and tool calls, as the host holds them: `haumea.hooks` declares them
// (`declared/parts.ts`) and binds their Effects to the plugin's host. A refusal can only narrow the Policy's authority.
import type { TicketFacts, ToolArgs } from "../agent/tool.ts";
import type { ActivityEntry } from "../admin/activity.ts";
import type { Work } from "./work.ts";
import type { ToolTier } from "../core/policy/config.ts";
import type { CallPurpose } from "../executor/tool/gates.ts";

/** One tool call of a Ticket's agent, as a hook sees it. */
export interface ToolCallEvent {
    /** The Ticket of the call: its id, its title and the id of the Source its request came from. */
    readonly ticket: TicketFacts;
    readonly call: {
        readonly id: string;
        readonly tool: string;
        readonly args: ToolArgs;
    };
    /** The tier the Policy gives the call. A call of the tier `deny` reaches no hook. */
    readonly tier: ToolTier;
    /**
     * Why the hook is asked. `call`: the agent made the call, and it runs if no hook objects. `replay`: a read
     * that a restart cut runs again. `reconcile`: the host is about to ask the tool's `reconcile` what became of
     * a write that a restart cut. The write does not run, so `{ confirm }` is not asked of anyone then; `{ deny }`
     * stops the lookup, and the call's outcome stays unknown for a person.
     */
    readonly purpose: CallPurpose;
}

/** The end of a call that ran. */
export interface ToolResultEvent extends ToolCallEvent {
    readonly result: { readonly text: string; readonly isError: boolean };
}

/** A hook's word to stop a call: the agent reads the reason. */
export interface Denial {
    readonly deny: string;
}

/**
 * A hook's word that a person must approve the call first: the call waits for an Approval as a call of the tier
 * `confirm` does, and the person reads the reason on the card.
 */
export interface Confirmation {
    readonly confirm: string;
}

/** Observations and refusals from a plugin, bound to its host. Observations grant no authority. */
export interface PluginHooks {
    /**
     * Best-effort notices while serving: stored Decisions, Reports and Ticket endings, opened Tickets, Approvals
     * asked and ended, and calls with an unknown outcome.
     */
    readonly activity?: (entry: ActivityEntry) => Work<void>;
    /**
     * Before a call that the Policy does not deny, and before a person is asked to approve it. Answer `{ deny }`
     * to stop the call, or `{ confirm }` to make it wait for a person. Each reason is a text. A hook that fails
     * stops the call too, and so does any other answer: a check that broke is not a check that passed. The host
     * checks the answer when the hook runs.
     */
    readonly toolCall?: (
        event: ToolCallEvent
    ) => Work<Denial | Confirmation | void>;
    /** After a call ran. It changes nothing: a hook that fails is logged, and the run goes on. */
    readonly toolResult?: (event: ToolResultEvent) => Work<void>;
}
