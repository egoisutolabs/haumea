// The gates of a guarded tool call: checks that are not the Policy's. A gate can object to a call before it runs
// (refuse it, or ask that a person confirms it) and is told after it ran. It can never allow a call: only the tool
// guard does. The plugins' hooks are behind this port; the Executor knows no plugin.
import { Context, Data, Effect } from "effect";
import type {
    AgentTool,
    TicketFacts,
    ToolArgs,
    ToolOutput,
} from "../../agent/tool.ts";
import type { Ticket } from "../../core/models/ticket.ts";
import type { ToolTier } from "../../core/policy/config.ts";

/** What a gate needs of a Ticket. */
export type TicketOfCall = Pick<Ticket, "id" | "title"> &
    Partial<Pick<Ticket, "channels">>;

/** One guarded call, as a gate sees it. */
export interface GatedCall {
    /** The Ticket of the call. Its channels name the Source it came from; a test may leave them out. */
    readonly ticket: TicketOfCall;
    readonly callId: string;
    readonly tool: string;
    readonly args: ToolArgs;
    readonly tier: ToolTier;
    /**
     * Why the gates are asked. `call`, the default: the agent made the call, and it runs if nothing objects.
     * `replay`: a read that a restart cut runs again. `reconcile`: the tool's lookup of a write that a restart
     * cut is about to be asked, and the write itself does not run.
     */
    readonly purpose?: CallPurpose;
}

/** Why the gates are asked about a call. */
export type CallPurpose = "call" | "replay" | "reconcile";

/** The facts of a Ticket that a plugin's tool and hooks read: its id, its title and the Source it came from. */
export const ticketFacts = (ticket: TicketOfCall): TicketFacts => ({
    id: ticket.id,
    title: ticket.title,
    source: ticket.channels?.[0]?.source ?? "",
});

/** A gate's objection to a call: it does not run, or it runs only after a person approved it. */
export type GateObjection = Data.TaggedEnum<{
    Refuse: { readonly why: string };
    Confirm: { readonly why: string };
}>;

/** Make a `Refuse` or a `Confirm`. */
export const GateObjection = Data.taggedEnum<GateObjection>();

/** The gates of one process, as the Executor asks them. */
export interface CallGates {
    /**
     * The gates' objection to a call, or nothing. A gate can make a call harder, never easier: it refuses the
     * call, or it asks that a person confirms it. It cannot allow a call: only the tool guard does.
     */
    readonly before: (
        call: GatedCall
    ) => Effect.Effect<GateObjection | undefined>;
    /** The call ran. Nothing a gate does here changes the run. */
    readonly after: (
        call: GatedCall,
        output: ToolOutput
    ) => Effect.Effect<void>;
}

/** The gates of this process. None by default. */
export const ToolGates = Context.Reference<CallGates>("haumea/ToolGates", {
    defaultValue: () => ({
        before: () => Effect.succeed(undefined),
        after: () => Effect.void,
    }),
});

/** How a call between the gates ended: a gate refused it and nothing ran, or it ran. */
export type Gated = Data.TaggedEnum<{
    Refused: { readonly why: string };
    Ran: { readonly output: ToolOutput };
}>;

/** Make a `Refused` or a `Ran`. */
export const Gated = Data.taggedEnum<Gated>();

/**
 * Run a call that the Policy allows between the gates. Every path that runs a guarded tool outside the agent's own
 * turn uses it (a watch's poll, a replay after a restart), so a gate's refusal holds on each of them.
 */
export const runGated = (
    gates: CallGates,
    call: GatedCall,
    tool: AgentTool,
    /** Why the call may not run any more, or nothing. It is asked after the gates, which may have waited. */
    whyNotNow: () => Effect.Effect<string | undefined>
) =>
    Effect.gen(function* () {
        const objection = yield* gates.before(call);

        // Nobody is there to ask on these paths: a call that needs a person's approval does not run.
        if (objection !== undefined)
            return Gated.Refused({
                why:
                    objection._tag === "Refuse"
                        ? objection.why
                        : `${call.tool} needs a person's approval here, and nobody can be asked: ${objection.why}`,
            });

        // Hooks may wait. Only the caller can recheck the authority and owner of this path.
        const why = yield* whyNotNow();

        if (why !== undefined) return Gated.Refused({ why });

        const output = yield* tool.run(call.args, {
            id: call.callId,
            ticket: ticketFacts(call.ticket),
        });

        yield* gates.after(call, output);

        return Gated.Ran({ output });
    });
