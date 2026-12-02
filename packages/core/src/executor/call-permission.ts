// Whether a tool call of a session may run. Three checks, in this order: the run still owns the Ticket; no gate
// objects to the call; the tool guard allows it under the Policy. A host tool changes only the Ticket's own
// records, so it needs only the first.
import { Effect } from "effect";
import type { CallPermission, ToolCall } from "../agent/loop.ts";
import type { AgentTool, ToolOutput } from "../agent/tool.ts";
import { current, isLive } from "../core/lifecycle/assignment.ts";
import type { Store } from "../core/ports.ts";
import { refusalText } from "../agent/refusal.ts";
import { unsettledCalls } from "../core/models/ticket.ts";
import { refusals, type Guard } from "./guard.ts";
import { NOT_OWNER } from "./host/tool.ts";
import type { HostToolRules } from "./host/tool-catalog.ts";
import type { Session } from "./session.ts";
import type { SlotHolder, WorkerSlots } from "./slots.ts";
import type { GatedCall, CallGates } from "./tool/gates.ts";

/** The session of a call, as its permission reads it: its Ticket, its Assignment, its Approvals and its slot. */
export type CallingSession = Pick<
    Session,
    "ticket" | "assignmentId" | "approved"
> &
    SlotHolder;

/** What the permission of a call reads. */
export interface CallPermissionDeps {
    /** The session this process has for a Ticket now. */
    readonly sessions: {
        readonly get: (ticketId: string) => CallingSession | undefined;
    };
    readonly store: Store["Service"];
    readonly slots: Pick<WorkerSlots, "outside">;
    readonly guard: Guard;
    readonly hostTools: HostToolRules;
    readonly gates: CallGates;
}

const NOT_THE_OWNER: CallPermission = { allowed: false, reason: NOT_OWNER };

/** The host's permission for a call of the session, before it runs. */
export const callPermission = (
    deps: CallPermissionDeps,
    session: CallingSession,
    call: ToolCall,
    tool: AgentTool
): Effect.Effect<CallPermission> =>
    Effect.gen(function* () {
        // The host authorizes against the stored Ticket: a committed stop or a replacement Assignment blocks
        // every new action of this run. For a host tool, the Engine's commands check the stored Ticket again in
        // their own transaction.
        if (!(yield* ownsTicket(deps, session))) return NOT_THE_OWNER;

        if (deps.hostTools.names.has(tool.name))
            return { allowed: true, reason: "host tool" };

        // A gate comes before the guard, so nobody is asked to approve a call that a gate refuses. A call the
        // Policy denies reaches no gate: the guard says why below.
        const gated = yield* gatedCall(deps, session, call, tool);

        // A write is not done a second time: while an earlier call of this tool on this Ticket may or may not
        // have happened, a new one does not run, whoever asks for it and whatever the Policy's tier (invariant
        // 5). A read changes nothing, so it runs. The stored Ticket is read: a settlement holds at once.
        if (gated.tier !== "read" && gated.tier !== "deny") {
            const earlier = unsettledCalls(
                yield* deps.store.ticket(session.ticket.id)
            ).find((entry) => entry.tool === tool.name);

            if (earlier !== undefined) {
                const refusal = refusals.heldByUnknown(
                    tool.name,
                    earlier.callId
                );

                return { allowed: false, reason: refusalText(refusal) };
            }
        }

        const objection =
            gated.tier === "deny" ? undefined : yield* deps.gates.before(gated);

        if (objection?._tag === "Refuse")
            return { allowed: false, reason: objection.why };

        const permission = yield* deps.guard.authorize({
            ticket: session.ticket,
            callId: call.id,
            tool: tool.name,
            args: call.args,
            // A call that waits for a person gives its worker slot to other Tickets meanwhile.
            whileWaiting: (wait) => deps.slots.outside(session, wait),
            // A gate that asks for a person makes the call `confirm`, whatever easier tier the Policy gives.
            confirmBecause: objection?.why,
        });

        if (!permission.allowed) return permission;

        // A stop or a replacement can come while a call waits for its Approval.
        if (!(yield* ownsTicket(deps, session))) return NOT_THE_OWNER;

        // The run of the call writes the Approval into its intent (`tool/run.ts`).
        if (permission.approvalId !== undefined)
            session.approved.set(call.id, permission.approvalId);

        return permission;
    });

/** Tell the gates that a guarded call ran. A host tool is no business of theirs. */
export const notifyGates = (
    deps: Pick<CallPermissionDeps, "guard" | "gates" | "hostTools">,
    session: CallingSession,
    call: ToolCall,
    tool: AgentTool,
    output: ToolOutput
) =>
    Effect.gen(function* () {
        if (deps.hostTools.names.has(tool.name)) return;

        yield* deps.gates.after(
            yield* gatedCall(deps, session, call, tool),
            output
        );
    });

/** Whether the session is this process's session of the Ticket, runs its current Assignment, and the Ticket is open. */
const ownsTicket = (
    deps: Pick<CallPermissionDeps, "sessions" | "store">,
    session: CallingSession
) =>
    Effect.gen(function* () {
        if (deps.sessions.get(session.ticket.id) !== session) return false;

        const stored = yield* deps.store.ticket(session.ticket.id);

        return isLive(current(stored, session.assignmentId, "live"));
    });

/** The call as a gate sees it, with the tier the Policy gives it now. */
const gatedCall = (
    deps: Pick<CallPermissionDeps, "guard">,
    session: CallingSession,
    call: ToolCall,
    tool: AgentTool
) =>
    Effect.gen(function* () {
        const gated: GatedCall = {
            ticket: session.ticket,
            callId: call.id,
            tool: tool.name,
            args: call.args,
            tier: yield* deps.guard.tierOf(
                session.ticket,
                tool.name,
                call.args
            ),
        };

        return gated;
    });
